import type { SupabaseClient } from "@supabase/supabase-js";

export const EOD_NOTE_LIMIT = 10000;

export function validEodNote(note: unknown): note is string {
  return typeof note === "string" && note.length <= EOD_NOTE_LIMIT && !note.includes("\0");
}

export type EodLookup =
  | {
      state: "ok";
      report: { manual_note: string | null; created_at: string; updated_at: string | null } | null;
    }
  | { state: "failed" };

export type EodSaveResult =
  /** `savedAt` is the stored version. Send it back as `basedOn` on the next edit. */
  | { ok: true; savedAt: string }
  | {
      ok: false;
      error: string;
      /** A different note was saved since `basedOn`. Nothing was written. */
      conflict?: { note: string | null; updatedAt: string };
      /** The day changed since the note was written. Nothing was written. */
      newDay?: true;
    };

/** One person's report for a day. A failed read is "failed", never "no report". */
export async function loadMyEod(
  db: SupabaseClient, employeeId: string, date: string,
): Promise<EodLookup> {
  try {
    const { data, error } = await db.from("eod_reports")
      .select("manual_note, created_at, updated_at")
      .eq("employee_id", employeeId).eq("report_date", date)
      .maybeSingle();
    return error ? { state: "failed" } : { state: "ok", report: data ?? null };
  } catch {
    return { state: "failed" };
  }
}

export type EodWrite =
  | { state: "saved"; at: string }
  | { state: "conflict"; note: string | null; updatedAt: string }
  | { state: "failed" };

/**
 * Save the report only if it is still the version `basedOn` names (null = there
 * was none). The condition is part of the write itself, so of two edits made in
 * the same instant the database lets one through and the other comes back as a
 * conflict. "saved" always means the stored note was read back.
 *
 * `dbCounts`: migration 0034 is in place and fills the counts. The null is on
 * purpose: without its trigger the column refuses the row instead of storing a
 * report with no counts.
 *
 * The client carries the employee's session and RLS. Never use a service key.
 */
export async function writeEod(
  db: SupabaseClient, employeeId: string, date: string, note: string,
  basedOn: string | null, dbCounts: boolean,
): Promise<EodWrite> {
  if (!validEodNote(note)) return { state: "failed" };
  const manual_note = note.trim() || null;
  let auto_summary = null;
  if (!dbCounts) {
    const [summary, pending] = await Promise.all([
      db.rpc("eod_summary", { emp: employeeId, d: date }),
      db.from("tasks").select("id", { count: "exact", head: true })
        .eq("assigned_to", employeeId).neq("status", "done")
        .eq("archived", false).not("deadline", "is", null),
    ]);
    if (summary.error || pending.error || pending.count == null || !summary.data ||
        !["created", "in_progress", "completed"].every(key => Number.isSafeInteger(summary.data[key]))) {
      return { state: "failed" };
    }
    auto_summary = { ...summary.data, pending: pending.count };
  }

  const values = { auto_summary, manual_note, updated_at: new Date().toISOString() };
  const reports = db.from("eod_reports");
  try {
    const { data } = await (basedOn === null
      ? reports.insert({ employee_id: employeeId, report_date: date, ...values })
      : reports.update(values).eq("employee_id", employeeId).eq("report_date", date).eq("updated_at", basedOn)
    ).select("manual_note, updated_at");
    if (data?.length === 1 && data[0].manual_note === manual_note) return { state: "saved", at: data[0].updated_at };
  } catch {
    // Fall through: the write may still have landed.
  }

  // Refused, or the reply was lost. The stored report decides; never write again.
  const now = await loadMyEod(db, employeeId, date);
  if (now.state === "failed" || !now.report) return { state: "failed" };
  const updatedAt = now.report.updated_at ?? now.report.created_at;
  if (now.report.manual_note === manual_note) return { state: "saved", at: updatedAt };
  if (basedOn !== null && Date.parse(updatedAt) === Date.parse(basedOn)) return { state: "failed" };
  return { state: "conflict", note: now.report.manual_note, updatedAt };
}
