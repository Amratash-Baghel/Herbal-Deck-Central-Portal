import { getUserAccess } from "@/lib/auth";
import { SectionTabs } from "@/components/section-tabs";

/**
 * Shared chrome for Tasks & Reporting: the sub-navigation tabs. The "Manage"
 * tab is shown only to admins + HR & Management. Each page still enforces its
 * own access — the tabs are just navigation.
 */
export default async function TasksLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const access = await getUserAccess();

  return (
    <>
      <SectionTabs
        label="Tasks"
        look="pill"
        tabs={[
          { href: "/tasks", label: "My Board" },
          { href: "/tasks/team", label: "Team" },
          { href: "/tasks/scheduler", label: "Scheduler" },
          { href: "/tasks/reports", label: "Reports" },
          ...(access?.canManageUsers ? [{ href: "/tasks/manage", label: "Manage" }] : []),
        ]}
      />
      {children}
    </>
  );
}
