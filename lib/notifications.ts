import { createAdminClient } from "@/lib/supabase/admin";
import { chunks, fetchAll, notMigrated } from "@/lib/query";
import type { NotificationType } from "@/lib/types";

/**
 * Server-side helpers for creating notifications.
 *
 * Notifications are inserted with the service-role client because one user
 * raising a notification for ANOTHER user is, by design, impossible under Row
 * Level Security (the notifications table has no INSERT policy). These helpers
 * are the single trusted path that writes them, and are only ever imported by
 * Server Actions that have already authenticated the caller.
 */

export interface NewNotification {
  recipientId: string;
  type: NotificationType;
  title: string;
  body?: string;
  /** Where clicking the notification takes the user (e.g. /chat?c=<id>). */
  link?: string;
  /** Structured payload, e.g. { conversationId } so the UI can react locally. */
  data?: Record<string, unknown> | null;
  /**
   * Names one scheduled alert ("overdue:<task>:<day>"). A person receives each
   * key once, however often the job that sends it runs.
   */
  dedupeKey?: string;
}

/**
 * Insert a batch of notifications. Silently no-ops on an empty list and never
 * throws into the caller — a failure to notify must not fail the underlying
 * action (posting an invoice, sending a message). Errors are logged instead.
 */
export async function notifyUsers(items: NewNotification[]): Promise<void> {
  await sendNotificationBatch(items);
}

/**
 * Insert notifications in bounded batches. False means some were not written;
 * calling again with the same dedupe keys delivers only the missing ones.
 */
export async function sendNotificationBatch(items: NewNotification[]): Promise<boolean> {
  const rows = items
    .filter((n) => n.recipientId)
    .map((n) => ({
      recipient_id: n.recipientId,
      type: n.type,
      title: n.title,
      body: n.body ?? "",
      link: n.link ?? null,
      data: n.data ?? null,
      ...(n.dedupeKey ? { dedupe_key: n.dedupeKey } : {}),
    }));
  if (rows.length === 0) return true;

  try {
    const admin = createAdminClient();
    const scheduled = rows.some((r) => r.dedupe_key);
    let ok = true;
    for (const batch of chunks(rows, 500)) {
      const { error: failed } = scheduled
        ? await admin.from("notifications").upsert(batch, { onConflict: "recipient_id,dedupe_key", ignoreDuplicates: true })
        : await admin.from("notifications").insert(batch);
      const error = scheduled && notMigrated(failed) ? await insertUnsent(admin, batch) : failed;
      if (error) console.error("Notification insert failed", error.code);
      ok &&= !error;
    }
    return ok;
  } catch {
    console.error("Notification delivery failed");
    return false;
  }
}

/**
 * Before migration 0035 there is no dedupe key to rely on, so skip what these
 * people already received in the last 20 hours. Covers a retry or a re-run, not
 * two runs at the same instant.
 */
async function insertUnsent(
  admin: ReturnType<typeof createAdminClient>,
  batch: { recipient_id: string; type: string; body: string; data: unknown; dedupe_key?: string }[],
) {
  const same = (n: { recipient_id: string; type: string; data: unknown }) =>
    `${n.recipient_id}|${n.type}|${(n.data as { taskId?: string } | null)?.taskId ?? ""}`;
  const since = new Date(Date.now() - 20 * 3_600_000).toISOString();
  const { data: sent, error } = await fetchAll<{ recipient_id: string; type: string; data: unknown }>((from, to) =>
    admin
      .from("notifications")
      .select("id, recipient_id, type, data")
      .in("type", [...new Set(batch.map((n) => n.type))])
      .gte("created_at", since)
      .order("id")
      .range(from, to),
  );
  if (error) return error;
  const had = new Set(sent!.map(same));
  const rows = batch.filter((n) => !had.has(same(n))).map((n) => ({ ...n, dedupe_key: undefined }));
  return rows.length ? (await admin.from("notifications").insert(rows)).error : null;
}

/**
 * The profile ids of everyone with billing/staff authority: admins plus members
 * of the HR & Management department. Deactivated accounts are excluded. Used to
 * alert management when a new invoice is posted. Optionally drops `excludeId`
 * (e.g. the poster, so they don't notify themselves).
 */
export async function getManagementUserIds(excludeId?: string): Promise<string[]> {
  try {
    const admin = createAdminClient();

    // The admins and the HR department don't depend on each other.
    const [{ data: admins }, { data: dept }] = await Promise.all([
      admin
        .from("profiles")
        .select("id")
        .eq("role", "admin")
        .is("deactivated_at", null),
      admin
        .from("departments")
        .select("id")
        .eq("slug", "hr-management")
        .maybeSingle(),
    ]);

    const ids = new Set<string>((admins ?? []).map((a) => a.id as string));

    if (dept) {
      // Each member's deactivated_at comes embedded, so soft-removed accounts
      // are dropped without a second lookup.
      type ProfileState = { deactivated_at: string | null };
      const { data: members } = await admin
        .from("profile_departments")
        .select("profile_id, profiles(deactivated_at)")
        .eq("department_id", dept.id);
      for (const m of (members ?? []) as unknown as {
        profile_id: string;
        profiles: ProfileState | ProfileState[] | null;
      }[]) {
        const p = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
        // Keep only active members (exclude soft-removed accounts).
        if (p && !p.deactivated_at) ids.add(m.profile_id);
      }
    }

    if (excludeId) ids.delete(excludeId);
    return [...ids];
  } catch (err) {
    console.error("getManagementUserIds failed:", err);
    return [];
  }
}
