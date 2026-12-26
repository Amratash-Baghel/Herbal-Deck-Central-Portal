"use client";

import { startTransition, useOptimistic } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

const LOOK = {
  line: {
    nav: "mb-6 flex flex-wrap gap-1 border-b",
    tab: "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition",
    on: "border-primary text-primary",
    off: "border-transparent text-muted-foreground hover:text-foreground",
  },
  pill: {
    nav: "board-tabs mb-4 flex max-w-full w-fit flex-wrap items-center rounded-3xl bg-card p-1 lg:flex-nowrap",
    tab: "rounded-full px-4 py-2 text-sm transition-colors",
    on: "bg-foreground font-semibold text-background",
    off: "text-muted-foreground hover:bg-accent",
  },
};

/**
 * The tabs inside Tasks, Billing and Reporting. The chosen tab lights up at the
 * click, while its page loads; if that fails, the light goes back.
 * Each page still enforces its own access: the tabs are just navigation.
 */
export function SectionTabs({
  label,
  tabs,
  look = "line",
}: {
  label: string;
  /** The section's own page comes first and only matches exactly. */
  tabs: { href: string; label: string }[];
  look?: keyof typeof LOOK;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [shown, setShown] = useOptimistic(pathname);
  const css = LOOK[look];
  return (
    <nav aria-label={label} className={css.nav}>
      {tabs.map(({ href, label }, i) => {
        const active = i === 0 ? shown === href : shown.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            prefetch={false} // usePrefetchOnIntent does it
            aria-current={active ? "page" : undefined}
            onNavigate={(e) => {
              e.preventDefault();
              startTransition(() => {
                setShown(href);
                router.push(href);
              });
            }}
            className={`${css.tab} ${active ? css.on : css.off}`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
