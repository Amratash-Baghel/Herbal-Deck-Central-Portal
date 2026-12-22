import "./studio.css";
import type { CSSProperties } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { dayRangeUTC, daysUntil, formatDayShort, formatHM, minutesInTZ, timeAgo } from "@/lib/time";
import { formatMoney } from "@/lib/money";
import { WORK_START_MIN } from "@/lib/attendance";
import { time } from "@/lib/perf";
import { fetchAll } from "@/lib/query";
import { invoiceTotals } from "@/lib/invoice-totals";
import { Avatar } from "@/components/avatar";
import { SplitText } from "@/components/split-text";
import { BillingIcon, CalendarIcon, CheckIcon, ClockIcon, ReportingIcon, TasksIcon, UsersIcon } from "@/components/icons";

const colors = [
  "#c72129",
  "var(--foreground)",
  "#d98a1c",
  "#3b6fd4",
  "#2f7d4f",
  "#8a8f98",
];
const board = "/tasks/manage";
const stroke = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, "aria-hidden": true } as const;
const ArrowOut = () => (
  <svg {...stroke} className="size-[13px]">
    <path d="M7 17L17 7M9 7h8v8" />
  </svg>
);
const ActivityIcon = ({ className }: { className: string }) => (
  <svg {...stroke} className={className}>
    <path d="M3 12h4l3-7 4 14 3-7h4" />
  </svg>
);
function Heading({
  title,
  subtitle,
  href,
  icon,
}: {
  title: string;
  subtitle: string;
  href: string;
  icon: React.ReactNode;
}) {
  return (
    <Link href={href} className="studio-label">
      <span className="studio-icon">{icon}</span>
      <span>
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </span>
      <span className="studio-icon ml-auto">
        <ArrowOut />
      </span>
    </Link>
  );
}

// Only the admin branch of DashboardPage renders this server component.
// All reads keep the caller's RLS and only the aggregate results reach the UI.
// Each panel depends on its own reads: one that fails says so, the rest stay.
type Staff = {
  id: string;
  full_name: string | null;
  avatar_path: string | null;
  profile_departments: { departments: { name: string } | null }[];
};
type Log = {
  employee_id: string;
  first_seen_at: string;
  last_seen_at: string;
  eod_submitted_at: string | null;
};
const Unavailable = () => <small role="status">Couldn’t load this. Refresh to try again.</small>;

export async function StudioOverview({ today }: { today: string }) {
  const db = await createClient();
  const { startISO } = dayRangeUTC(today);
  const weekStart = new Date(
    Date.parse(startISO) - 6 * 86_400_000,
  ).toISOString();
  const [
    open,
    late,
    shipped,
    staff,
    logs,
    invoices,
    events,
    activity,
    departments,
  ] = await time("dashboard:studio", () =>
    Promise.all([
      db
        .from("tasks")
        .select("id,title,assigned_to,deadline,department_id", { count: "exact" })
        .eq("archived", false)
        .neq("status", "done")
        .order("deadline", { nullsFirst: false })
        .limit(5),
      db
        .from("tasks")
        .select("id", { head: true, count: "exact" })
        .eq("archived", false)
        .neq("status", "done")
        .lt("deadline", today),
      fetchAll<{ department_id: string; completed_at: string }>((from, to) =>
        db
          .from("tasks")
          .select("department_id,completed_at")
          .eq("status", "done")
          .gte("completed_at", weekStart)
          .order("id")
          .range(from, to),
      ),
      fetchAll<Staff>((from, to) =>
        db
          .from("profiles")
          .select(
            "id,full_name,avatar_path,profile_departments(departments(name))",
          )
          .is("deactivated_at", null)
          .neq("role", "admin")
          .order("id")
          .range(from, to)
          .overrideTypes<Staff[], { merge: false }>(),
      ),
      fetchAll<Log>((from, to) =>
        db
          .from("activity_logs")
          .select("employee_id,first_seen_at,last_seen_at,eod_submitted_at")
          .eq("date", today)
          .order("last_seen_at", { ascending: false })
          .order("employee_id")
          .range(from, to),
      ),
      invoiceTotals(db),
      db
        .from("calendar_events")
        .select("title,event_time")
        .eq("event_date", today)
        .order("event_time")
        .limit(3),
      db
        .from("task_activity")
        .select("id,actor_id,task_title,action,to_status,created_at")
        .gte("created_at", startISO)
        .order("created_at", { ascending: false })
        .limit(5),
      db.from("departments").select("id,name").order("name"),
    ]),
  );
  const attendanceKnown = !staff.error && !logs.error;
  const people = new Map((staff.data ?? []).map((p) => [p.id, p]));
  const attended = (logs.data ?? []).filter((l) => people.has(l.employee_id));
  const filed = attended.filter((l) => l.eod_submitted_at).length;
  const onTime = attended.filter(
    (l) => l.first_seen_at && (minutesInTZ(l.first_seen_at) ?? Infinity) <= WORK_START_MIN,
  ).length;
  const pct = people.size ? Math.round((100 * filed) / people.size) : 0;
  const tasks = open.data ?? [];
  const first = tasks[0];
  const weekly = shipped.data ?? [];
  const counts = new Map<string, number>();
  for (const task of weekly)
    counts.set(task.department_id, (counts.get(task.department_id) ?? 0) + 1);
  const groups = (departments.data ?? [])
    .map((d) => ({ ...d, n: counts.get(d.id) ?? 0 }))
    .sort((a, b) => b.n - a.n);
  const pending = invoices?.filter((i) => i.status === "pending");
  const shippedToday = weekly.filter(
    (t) => Date.parse(t.completed_at) >= Date.parse(startISO),
  ).length;
  const metrics = [
    ["Open tasks", open.error ? "—" : open.count, "To do and in progress", board, TasksIcon],
    [
      "Shipped today",
      shipped.error ? "—" : shippedToday,
      shipped.error ? "Couldn’t load" : `${weekly.length} in the last 7 days`,
      board,
      CheckIcon,
    ],
    [
      "Awaiting clearing",
      pending
        ? formatMoney(
            pending.reduce((s, r) => s + r.amount, 0),
            "INR",
          ).replace(/\.00$/, "")
        : "View queue",
      pending ? `${pending.reduce((s, r) => s + r.invoices, 0)} invoices waiting` : "Couldn’t load",
      "/billing/clearing",
      BillingIcon,
    ],
    [
      "On time",
      attended.length
        ? Math.round((onTime * 100) / attended.length) + "%"
        : "—",
      attendanceKnown ? `${attended.length - onTime} arrived late today` : "Couldn’t load",
      "/reporting/attendance",
      ClockIcon,
    ],
  ] as const;
  const names = new Map((departments.data ?? []).map((d) => [d.id, d.name]));
  const about = (t: { department_id: string; assigned_to: string | null }) =>
    [names.get(t.department_id), t.assigned_to ? people.get(t.assigned_to)?.full_name : "Unassigned"].filter(Boolean).join(" · ");
  const due = tasks.filter((t) => t.deadline);
  const agenda: { when: string; title: string; meta: string; href: string; tone?: "late" | "today" }[] = [
    ...(events.data ?? []).map((e) => ({
      when: e.event_time?.slice(0, 5) || "All day",
      title: e.title,
      meta: "Calendar",
      href: "/calendar/" + today,
    })),
    ...due.map((t) => ({
      when: t.deadline < today ? "Overdue" : t.deadline === today ? "Today" : formatDayShort(t.deadline, today),
      title: t.title,
      meta: about(t),
      href: board + "#task-" + t.id,
      tone: t.deadline < today ? ("late" as const) : t.deadline === today ? ("today" as const) : undefined,
    })),
  ].slice(0, 5);
  if (new Date(today + "T00:00:00Z").getUTCDay() !== 0)
    agenda.push({
      when: "6:00 PM",
      title: "End-of-day reports close",
      meta: "Everyone",
      href: "/reporting/eod",
      tone: "today",
    });
  const weekday = new Date(today + "T00:00:00Z").toLocaleDateString("en-IN", {
    weekday: "long",
    timeZone: "UTC",
  });
  const daysLate = first?.deadline ? -(daysUntil(first.deadline) ?? 0) : 0;
  const headline = `${open.error ? "—" : open.count} open tasks, ${late.error ? "—" : late.count} overdue and ${attendanceKnown ? filed : "—"} reports in so far.`;
  const now = new Date().getTime();
  const state = (l: Log) =>
    l.eod_submitted_at
      ? ({ label: "EOD sent", dot: "#9aa0a6", tone: "bg-soft text-foreground" } as const)
      : now - Date.parse(l.last_seen_at) < 15 * 60_000
        ? ({ label: "Active", dot: "#2fa35f", tone: "bg-ok-bg text-ok" } as const)
        : ({ label: `Seen ${formatHM(l.last_seen_at)}`, dot: "#d98a1c", tone: "bg-tint text-tint-ink" } as const);
  const stillIn = attended.length - filed;
  return (
    <div className="studio-grid">
      <div className="studio-left">
        <section data-m="card" className="studio-hero">
          <div>
            <p>{weekday} at Studio 23</p>
            <h2 data-split aria-label={headline}>
              <SplitText text={headline} />
            </h2>
            {first && (
              <Link href={board + "#task-" + first.id} className="studio-feature">
                <Avatar
                  name={people.get(first.assigned_to)?.full_name || "Task"}
                  path={null}
                  className="size-[38px] shrink-0 rounded-full"
                  fallbackClassName="bg-[#141620] text-white text-xs font-semibold"
                />
                <span className="min-w-0 flex-1">
                  <strong>{first.title}</strong>
                  <small>
                    {about(first)} ·{" "}
                    {!first.deadline
                      ? "No deadline"
                      : daysLate > 0
                        ? `${daysLate} day${daysLate === 1 ? "" : "s"} overdue`
                        : daysLate === 0
                          ? "Due today"
                          : `Due ${formatDayShort(first.deadline, today)}`}
                  </small>
                </span>
                <span>
                  <ArrowOut /> Open task
                </span>
              </Link>
            )}
          </div>
          <Link
            href="/reporting/eod"
            className="studio-ring"
            data-m="ring"
            data-ring={pct}
            style={{ "--s23a": pct + "%" } as CSSProperties}
          >
            <span>
              <b data-m="dg">{attendanceKnown ? `${pct}%` : "—"}</b>
              reports in
            </span>
          </Link>
        </section>
        <div className="studio-metrics">
          {metrics.map(([label, value, caption, href, Icon]) => (
            <Link data-m="kpi" key={label} href={href}>
              <span>
                <Icon className="size-[13px]" />
                {label}
              </span>
              <b data-m="dg">{value}</b>
              <span>{caption}</span>
            </Link>
          ))}
        </div>
        <div className="studio-bottom">
          <section data-m="card">
            <Heading
              title="Departments"
              subtitle="Share of tasks shipped in 7 days"
              href={board}
              icon={<TasksIcon className="size-3.5" />}
            />
            {(shipped.error || departments.error) && <Unavailable />}
            {!shipped.error &&
              groups.slice(0, 6).map((g, i) => {
                const share = weekly.length ? Math.round((g.n * 100) / weekly.length) : 0;
                return (
                  <div className="studio-row" data-m="row" key={g.id}>
                    <i style={{ background: colors[i] }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{g.name}</span>
                      <small>{g.n} shipped</small>
                    </span>
                    <span className="studio-track">
                      <span data-m="bar" style={{ width: share + "%", background: colors[i] }} />
                    </span>
                    <span className="w-8 text-right text-[12.5px] font-semibold">{share}%</span>
                  </div>
                );
              })}
          </section>
          <section data-m="card">
            <Heading
              title="Today’s agenda"
              subtitle={`${events.data?.length ?? 0} on the calendar · ${due.length} task${due.length === 1 ? "" : "s"} due next`}
              href="/calendar"
              icon={<CalendarIcon className="size-3.5" />}
            />
            {(events.error || open.error) && <Unavailable />}
            {agenda.map((a, i) => (
              <Link key={i} className={`studio-agenda ${a.tone ? "is-" + a.tone : ""}`} href={a.href}>
                <time>{a.when}</time>
                <i />
                <span>
                  <strong className="line-clamp-2">{a.title}</strong>
                  <small>{a.meta}</small>
                </span>
              </Link>
            ))}
          </section>
        </div>
      </div>
      <aside className="studio-rail">
        {/* Owners don't clock in, so the design's personal timer and break
            button become the studio's own day here. */}
        <section data-m="card" className="studio-day">
          <div className="studio-label">
            <span className="studio-icon">
              <ClockIcon className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <strong>Studio day</strong>
              <small>{attendanceKnown ? `${onTime} on time · ${attended.length - onTime} late` : "Attendance today"}</small>
            </span>
            <span className="studio-state bg-white/12">{attendanceKnown ? people.size - filed : "—"} EOD pending</span>
          </div>
          <div className="flex items-center justify-between gap-2.5">
            <b>{attendanceKnown ? `${attended.length} / ${people.size}` : "—"}</b>
            <span className="flex gap-1.5">
              <Link href="/reporting/attendance" aria-label="Open attendance" title="Attendance">
                <UsersIcon className="size-3.5" />
              </Link>
              <Link href="/reporting/eod" aria-label="Open end-of-day reports" title="End-of-day reports">
                <ReportingIcon className="size-3.5" />
              </Link>
            </span>
          </div>
          <span className="studio-clock">
            {attendanceKnown ? `${stillIn} on the clock` : "In today"}
            {!shipped.error ? ` · ${shippedToday} tasks done today` : ""}
          </span>
        </section>
        <section data-m="card" className="studio-people">
          <Heading
            title="Who’s around"
            subtitle={attendanceKnown ? `${attended.length} in today · ${filed} sent EOD` : "Attendance today"}
            href="/reporting"
            icon={<UsersIcon className="size-3.5" />}
          />
          {attended.slice(0, 6).map((l) => {
            const p = people.get(l.employee_id)!;
            const s = state(l);
            return (
              <Link href={"/reporting/employees/" + p.id} className="studio-person" key={p.id}>
                <span className="studio-dot" style={{ "--dot": s.dot } as CSSProperties}>
                  <Avatar
                    name={p.full_name || "Employee"}
                    path={p.avatar_path}
                    className="size-[34px] rounded-full"
                    fallbackClassName="bg-inv text-on-inv text-xs font-bold"
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{p.full_name || "Employee"}</strong>
                  <small>{p.profile_departments?.[0]?.departments?.name || "Team"}</small>
                </span>
                <span className={`studio-state ${s.tone}`}>{s.label}</span>
              </Link>
            );
          })}
          {!attendanceKnown ? <Unavailable /> : !attended.length && <small>No check-ins yet today.</small>}
        </section>
        <section data-m="card" className="studio-people">
          <Heading
            title="Activity"
            subtitle="What the studio just did"
            href="/reporting"
            icon={<ActivityIcon className="size-3.5" />}
          />
          {(activity.data ?? []).map((a) => {
            const who = people.get(a.actor_id)?.full_name || "Studio";
            return (
              <div key={a.id} className="studio-act">
                <Avatar
                  name={who}
                  path={null}
                  className="size-[26px] shrink-0 rounded-full"
                  fallbackClassName="bg-brand text-white text-[11px] font-bold"
                />
                <span className="line-clamp-2 min-w-0 flex-1">
                  <strong>{who}</strong>{" "}
                  {a.to_status === "done"
                    ? "completed"
                    : a.action === "status_changed"
                      ? "moved"
                      : a.action.replace(/_/g, " ")}{" "}
                  {a.task_title}
                </span>
                <small>{timeAgo(a.created_at)}</small>
              </div>
            );
          })}
          {activity.error ? <Unavailable /> : !activity.data?.length && <small>No task changes yet today.</small>}
        </section>
      </aside>
    </div>
  );
}
