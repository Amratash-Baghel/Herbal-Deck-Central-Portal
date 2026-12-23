import { requireReportViewer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/page-header";
import { EodList } from "@/components/reporting/eod-list";
import { time } from "@/lib/perf";
import { loadReportPeople } from "@/lib/report-scope";
import type { DeptRef } from "@/components/tasks/types";
import type { EodReport } from "@/lib/types";

/** A real calendar day. Anything else in the link is ignored. */
const isDay = (s: unknown): s is string =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  new Date(`${s}T00:00:00Z`).toJSON()?.slice(0, 10) === s;

/**
 * EOD Reports — the full submitted-report history (admins + HR & Management,
 * and team leads for their own departments),
 * filterable by employee, department, and date range. Each report opens to show
 * the manual note plus that day's task timeline with exact timestamps. A
 * ?employee=&date= link (e.g. from the Team Overview) pre-selects and opens
 * that specific report.
 */
export default async function EodReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ employee?: string; date?: string }>;
}) {
  const { employee, date } = await searchParams;
  const access = await requireReportViewer();
  const supabase = await createClient();
  const day = isDay(date) ? date : "";
  const reportRows = () => supabase.from("eod_reports").select("*");

  const [recent, linked, people, { data: depts }] = await time("reporting/eod:queries", () =>
    Promise.all([
      reportRows()
        .order("report_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(300),
      // A linked day can be older than the latest 300 reports.
      day ? reportRows().eq("report_date", day).order("created_at", { ascending: false }) : { data: [], error: null },
      loadReportPeople(supabase, access),
      supabase.from("departments").select("id, name, slug").order("name"),
    ]),
  );

  const header = (
    <PageHeader
      title="EOD Reports"
      description="Every submitted end-of-day report — open one to see the full day's activity."
    />
  );
  if (recent.error || linked.error || people === "unavailable") {
    return (
      <>
        {header}
        <p role="status" className="rounded-xl border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          Couldn’t load the reports. Refresh to try again.
        </p>
      </>
    );
  }

  const reports = [
    ...new Map(([...recent.data, ...linked.data] as EodReport[]).map((r) => [r.id, r])).values(),
  ];
  const authors = new Set(reports.map((r) => r.employee_id));
  return (
    <>
      {header}
      <EodList
        reports={reports}
        people={people.filter((p) => p.current || authors.has(p.id))}
        departments={((depts ?? []) as DeptRef[]).filter(
          (d) => access.canManageUsers || access.departmentIds.includes(d.id),
        )}
        initialEmployee={employee ?? ""}
        initialDate={day}
      />
    </>
  );
}
