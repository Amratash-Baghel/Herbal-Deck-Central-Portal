import { requireReportViewer } from "@/lib/auth";
import { SectionTabs } from "@/components/section-tabs";

/**
 * Reporting shell — admins, HR & Management, and team leads. Team leads see
 * only their own department(s); each page scopes the data accordingly, and RLS
 * on activity_logs / eod_reports / task_activity independently confines what
 * every viewer can read.
 */
export default async function ReportingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireReportViewer();

  return (
    <>
      <SectionTabs
        label="Reporting"
        tabs={[
          { href: "/reporting", label: "Team Overview" },
          { href: "/reporting/attendance", label: "Attendance" },
          { href: "/reporting/eod", label: "EOD Reports" },
          { href: "/reporting/employees", label: "Employee Reviews" },
        ]}
      />
      {children}
    </>
  );
}
