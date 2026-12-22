import { authorizedCron } from "@/lib/cron-auth";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotificationBatch } from "@/lib/notifications";
import { fetchAll } from "@/lib/query";
import { localDateISO } from "@/lib/time";

/**
 * EOD reminder — 30 minutes before end of day. Triggered by Vercel Cron (see
 * `vercel.json`, scheduled for 17:30 IST). Not tied to any user session.
 *
 * Warns every active employee who hasn't yet submitted today's EOD that they
 * have 30 minutes left before their attendance is marked incomplete. The
 * companion `eod-finalize` cron (18:00 IST) does the marking.
 *
 * Auth: Vercel automatically sends `Authorization: Bearer <CRON_SECRET>` for
 * configured Cron Jobs when the `CRON_SECRET` environment variable is set —
 * that's what's checked here, so this endpoint can't be triggered externally.
 */
export async function GET(request: NextRequest) {
  if (!authorizedCron(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const today = localDateISO();

  // Sunday is the only non-working day — no EOD is expected, so no reminders.
  if (new Date(`${today}T00:00:00Z`).getUTCDay() === 0) {
    return NextResponse.json({ notified: 0, skipped: "sunday" });
  }

  const [{ data: profiles, error: profileError }, { data: submitted, error: reportError }] = await Promise.all([
    // Owner-level accounts neither file an EOD nor clock in (same policy as
    // /tasks/reports and the dashboard), so never nag them for one.
    fetchAll<{ id: string }>((from, to) =>
      admin.from("profiles").select("id").is("deactivated_at", null).neq("role", "admin").order("id").range(from, to)),
    fetchAll<{ employee_id: string }>((from, to) =>
      admin.from("eod_reports").select("employee_id").eq("report_date", today).order("employee_id").range(from, to)),
  ]);

  if (profileError || reportError) return NextResponse.json({ error: "Reminder lookup failed" }, { status: 503 });

  const submittedIds = new Set((submitted ?? []).map((r) => r.employee_id));
  const pending = (profiles ?? [])
    .map((p) => p.id)
    .filter((id) => !submittedIds.has(id));

  if (pending.length === 0) {
    return NextResponse.json({ notified: 0 });
  }

  // One reminder per person per day, however often this runs (dedupe key).
  const sent = await sendNotificationBatch(
    pending.map((recipientId) => ({
      recipientId,
      type: "eod_reminder" as const,
      title: "You haven't submitted your EOD yet",
      body: "Submit within 30 minutes or your attendance for today will be marked incomplete.",
      link: "/tasks/reports",
      dedupeKey: `eod-reminder:${today}`,
    })),
  );

  if (!sent) return NextResponse.json({ error: "Reminder delivery failed" }, { status: 503 });
  return NextResponse.json({
    notified: pending.length,
  });
}
