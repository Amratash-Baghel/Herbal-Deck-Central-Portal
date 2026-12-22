import type { SupabaseClient } from "@supabase/supabase-js";

export const EOD_NOTE_LIMIT = 10000;

export function validEodNote(note: unknown): note is string {
  return typeof note === "string" && note.length <= EOD_NOTE_LIMIT && !note.includes("\0");
}

/** The client carries the employee's session and RLS. Never use a service key. */
export async function writeEod(
  db: SupabaseClient, employeeId: string, date: string, note: string, atomic: boolean,
): Promise<boolean> {
  if (!validEodNote(note)) return false;
  const manual_note = note.trim() || null;
  if (atomic) {
    // A failed or ambiguous write must never trigger a second write.
    const { data, error } = await db.rpc("save_my_eod_v1", { note: manual_note, expected_date: date });
    return !error && data === true;
  }

  const [summary, pending] = await Promise.all([
    db.rpc("eod_summary", { emp: employeeId, d: date }),
    db.from("tasks").select("id", { count: "exact", head: true })
      .eq("assigned_to", employeeId).neq("status", "done")
      .eq("archived", false).not("deadline", "is", null),
  ]);
  if (summary.error || pending.error || pending.count == null || !summary.data ||
      !["created", "in_progress", "completed"].every(key => Number.isSafeInteger(summary.data[key]))) {
    return false;
  }

  const { error } = await db.from("eod_reports").upsert({
    employee_id: employeeId,
    report_date: date,
    auto_summary: { ...summary.data, pending: pending.count },
    manual_note,
    updated_at: new Date().toISOString(),
  }, { onConflict: "employee_id,report_date" });
  return !error;
}
