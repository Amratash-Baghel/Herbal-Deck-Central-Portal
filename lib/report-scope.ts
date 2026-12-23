import type { SupabaseClient } from "@supabase/supabase-js";
import type { UserAccess } from "@/lib/auth";

/**
 * Whose end-of-day reports an account may read. The same rule as the eod_select
 * policy: managers everyone, team leads their own departments, others nobody
 * else's (`null`: show no team panel at all).
 */
type Access = Pick<UserAccess, "canManageUsers" | "isTeamLead" | "departmentIds"> & {
  profile: Pick<UserAccess["profile"], "id" | "full_name" | "email">;
};
export const reportScope = (a: Access): "all" | string[] | null =>
  a.canManageUsers ? "all" : a.isTeamLead ? a.departmentIds : null;

/** Profiles in scope. Someone in two of the departments is still one row. */
function profilesIn(db: SupabaseClient, scope: "all" | string[], columns: string) {
  const all = scope === "all";
  const q = db
    .from("profiles")
    .select(`${columns}, profile_departments${all ? "" : "!inner"}(department_id)`)
    .order("full_name", { nullsFirst: false });
  return all ? q : q.in("profile_departments.department_id", scope);
}

type Named = { id: string; full_name: string | null; email: string };
const nameOf = (p: Named) => p.full_name || p.email;

export type TeamReports = {
  people: { id: string; name: string; avatarPath: string | null; filed: boolean }[];
  filed: number;
  total: number;
};

/**
 * Who has sent today's report, out of the active staff in scope (owners don't
 * file). One read returns people and reports together, so the two numbers and
 * the faces can't disagree and a failure is "unavailable", never 0.
 */
export async function loadTeamReports(
  db: SupabaseClient,
  access: Access,
  today: string,
): Promise<TeamReports | "unavailable" | null> {
  const scope = reportScope(access);
  if (!scope) return null;
  if (!scope.length) return { people: [], filed: 0, total: 0 };

  type Row = Named & { avatar_path: string | null; eod_reports: unknown[] };
  const { data, error } = await profilesIn(db, scope, "id, full_name, email, avatar_path, eod_reports(report_date)")
    .eq("eod_reports.report_date", today)
    .is("deactivated_at", null)
    .neq("role", "admin");
  if (error) return "unavailable";

  const people = (data as unknown as Row[]).map((p) => ({
    id: p.id,
    name: nameOf(p),
    avatarPath: p.avatar_path,
    filed: p.eod_reports.length > 0,
  }));
  return { people, filed: people.filter((p) => p.filed).length, total: people.length };
}

/**
 * Names for the report history: the same people (`current`), plus those in scope
 * who no longer file, so their past reports keep a name. Never anyone outside it.
 */
export async function loadReportPeople(db: SupabaseClient, access: Access) {
  const scope = reportScope(access);
  if (!scope) return [];
  // A lead without a department can still read their own past reports.
  if (!scope.length) return [{ id: access.profile.id, name: nameOf(access.profile), departmentIds: [], current: false }];

  type Row = Named & { role: string; deactivated_at: string | null; profile_departments: { department_id: string }[] };
  const { data, error } = await profilesIn(db, scope, "id, full_name, email, role, deactivated_at");
  if (error) return "unavailable";
  return (data as unknown as Row[]).map((p) => ({
    id: p.id,
    name: nameOf(p) + (p.deactivated_at ? " (former)" : ""),
    departmentIds: p.profile_departments.map((m) => m.department_id),
    current: !p.deactivated_at && p.role !== "admin",
  }));
}
