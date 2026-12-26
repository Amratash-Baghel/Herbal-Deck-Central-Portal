import { getUserAccess } from "@/lib/auth";
import { SectionTabs } from "@/components/section-tabs";

/**
 * Shared chrome for the billing section: the sub-navigation tabs. The "Clear"
 * tab is shown only to billing managers. Each page still enforces its own
 * access — the tabs are just navigation.
 */
export default async function BillingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const access = await getUserAccess();

  return (
    <>
      <SectionTabs
        label="Billing"
        tabs={[
          { href: "/billing", label: "Overview" },
          { href: "/billing/generate", label: "Generate" },
          { href: "/billing/post", label: "Post" },
          // Team leads (and managers) get the read-only department invoice view.
          ...(access?.canViewDeptInvoices ? [{ href: "/billing/department", label: "Department" }] : []),
          ...(access?.canManageBilling
            ? [
                { href: "/billing/clearing", label: "Clear" },
                { href: "/billing/analytics", label: "Analytics" },
                { href: "/billing/petty-cash", label: "Petty Cash" },
              ]
            : []),
        ]}
      />
      {children}
    </>
  );
}
