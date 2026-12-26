import "./studio.css";
import type { ComponentType, CSSProperties, ReactNode, SVGProps } from "react";
import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { SplitText } from "@/components/split-text";
import { timeAgo } from "@/lib/time";

/**
 * The approved dashboard's building blocks, shared by the owner's page
 * (studio-overview.tsx) and everyone else's (my-overview.tsx). Presentation
 * only: each page loads its own data and hands over what it may show.
 */
const stroke = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, "aria-hidden": true } as const;
export const ArrowOut = () => (
  <svg {...stroke} className="size-[13px]">
    <path d="M7 17L17 7M9 7h8v8" />
  </svg>
);
export const ActivityIcon = ({ className }: { className: string }) => (
  <svg {...stroke} className={className}>
    <path d="M3 12h4l3-7 4 14 3-7h4" />
  </svg>
);
export const Unavailable = () => <small role="status">Couldn’t load this. Refresh to try again.</small>;

export function Heading({
  title,
  subtitle,
  href,
  icon,
}: {
  title: string;
  subtitle: string;
  href: string;
  icon: ReactNode;
}) {
  return (
    <Link prefetch={false} href={href} className="studio-label">
      <span className="studio-icon">{icon}</span>
      <span>
        <strong role="heading" aria-level={2}>{title}</strong>
        <small>{subtitle}</small>
      </span>
      <span className="studio-icon ml-auto">
        <ArrowOut />
      </span>
    </Link>
  );
}

/** The red summary: a sentence, the task to open first, and a progress ring. */
export function Hero({
  eyebrow,
  headline,
  feature,
  ring,
}: {
  eyebrow: string;
  headline: string;
  feature?: { href: string; who: string; title: string; meta: string } | null;
  ring: { href: string; pct: number; value: string; label: string; name?: string };
}) {
  return (
    <section data-m="card" className="studio-hero">
      <div>
        <p>{eyebrow}</p>
        <h2 data-split aria-label={headline}>
          <SplitText text={headline} />
        </h2>
        {feature && (
          <Link prefetch={false} href={feature.href} className="studio-feature">
            <Avatar
              name={feature.who}
              path={null}
              className="size-[38px] shrink-0 rounded-full"
              fallbackClassName="bg-[#141620] text-white text-xs font-semibold"
            />
            <span className="min-w-0 flex-1">
              <strong title={feature.title}>{feature.title}</strong>
              <small>{feature.meta}</small>
            </span>
            <span>
              <ArrowOut /> Open task
            </span>
          </Link>
        )}
      </div>
      <Link prefetch={false}
        href={ring.href}
        className="studio-ring"
        aria-label={ring.name}
        data-m="ring"
        data-ring={ring.pct}
        style={{ "--s23a": ring.pct + "%" } as CSSProperties}
      >
        <span>
          <b data-m="dg">{ring.value}</b>
          {ring.label}
        </span>
      </Link>
    </section>
  );
}

export type Metric = readonly [
  label: string,
  value: ReactNode,
  caption: string,
  href: string,
  icon: ComponentType<SVGProps<SVGSVGElement>>,
];
export function Metrics({ items }: { items: readonly Metric[] }) {
  return (
    <div className="studio-metrics">
      {items.map(([label, value, caption, href, Icon]) => (
        // The sidebar already prefetches /tasks. A second copy per filter costs two
        // requests per card on every visit and measured no faster to open.
        <Link prefetch={false} data-m="kpi" key={label} href={href}>
          <span>
            <Icon className="size-[13px]" />
            {label}
          </span>
          <b data-m="dg">{value}</b>
          <span>{caption}</span>
        </Link>
      ))}
    </div>
  );
}

export type AgendaItem = { when: string; title: string; meta: string; href: string; tone?: "late" | "today" };
export const Agenda = ({ items }: { items: AgendaItem[] }) =>
  items.map((a, i) => (
    <Link prefetch={false} key={i} className={`studio-agenda ${a.tone ? "is-" + a.tone : ""}`} href={a.href}>
      <time>{a.when}</time>
      <i />
      <span>
        <strong className="line-clamp-2">{a.title}</strong>
        <small>{a.meta}</small>
      </span>
    </Link>
  ));

export type ActivityEntry = {
  id: string;
  task_title: string | null;
  action: string;
  to_status: string | null;
  created_at: string;
};
/** One line of "who did what to which task". */
export function Activity({ who, entry }: { who: string; entry: ActivityEntry }) {
  return (
    <div className="studio-act">
      <Avatar
        name={who}
        path={null}
        className="size-[26px] shrink-0 rounded-full"
        fallbackClassName="bg-brand text-white text-[11px] font-bold"
      />
      <span className="line-clamp-2 min-w-0 flex-1">
        <strong>{who}</strong>{" "}
        {entry.to_status === "done"
          ? "completed"
          : entry.action === "status_changed"
            ? "moved"
            : entry.action.replace(/_/g, " ")}{" "}
        {entry.task_title}
      </span>
      <small>{timeAgo(entry.created_at)}</small>
    </div>
  );
}
