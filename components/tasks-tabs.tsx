"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Sub-navigation across the Tasks & Reporting tools. The "Manage" tab (the
 * all-departments dashboard) only appears for admins + HR & Management.
 */
export function TasksTabs({ canManage }: { canManage: boolean }) {
  const pathname = usePathname();

  const tabs = [
    { href: "/tasks", label: "My Board", exact: true },
    { href: "/tasks/team", label: "Team" },
    { href: "/tasks/scheduler", label: "Scheduler" },
    { href: "/tasks/reports", label: "Reports" },
    ...(canManage ? [{ href: "/tasks/manage", label: "Manage" }] : []),
  ];

  return (
    <nav aria-label="Tasks" className="board-tabs mb-4 flex max-w-full w-fit flex-wrap items-center rounded-3xl bg-card p-1 lg:flex-nowrap">
      {tabs.map((tab) => {
        const active = tab.exact
          ? pathname === tab.href
          : pathname.startsWith(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`rounded-full px-4 py-2 text-sm transition-colors ${active ? "bg-foreground font-semibold text-background" : "text-muted-foreground hover:bg-accent"}`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
