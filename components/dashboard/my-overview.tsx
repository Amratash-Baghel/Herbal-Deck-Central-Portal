import { Suspense } from "react";
import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { QuickAdd } from "@/components/dashboard/quick-add";
import {
  Activity, ActivityIcon, Agenda, Heading, Hero, Metrics, Unavailable, type AgendaItem, type Metric,
} from "@/components/dashboard/studio-parts";
import { TaskRow } from "@/components/dashboard/task-row";
import { TeamReports } from "@/components/dashboard/team-reports";
import { CalendarIcon, ChatIcon, CheckIcon, ClockIcon, TasksIcon } from "@/components/icons";
import { EodNoteForm } from "@/components/tasks/eod-note-form";
import { WORK_END_MIN, WORK_START_MIN, isSunday } from "@/lib/attendance";
import type { UserAccess } from "@/lib/auth";
import { loadMyEod } from "@/lib/eod";
import { dayHeadline, dayProgress, loadMyTasks, type MyTask, type MyTasks } from "@/lib/my-day";
import { time } from "@/lib/perf";
import { createClient } from "@/lib/supabase/server";
import { noteColor } from "@/lib/tasks";
import { daysUntil, formatClockTZ, formatDayShort, minutesInTZ } from "@/lib/time";

type Me = { id: string; name: string; noteColor: string | null };

/** How long the page waits for every panel before showing the ones it has. */
const PANEL_WAIT_MS = 800;

/**
 * Everyone's dashboard except the owner's: the approved layout, filled only with
 * the signed-in person's own work. Every read is theirs (RLS and an explicit
 * filter). The panels normally appear together; if one read is slow, the others
 * stop waiting for it, so the report form never hangs on another panel.
 */
export async function MyOverview({ access, today }: { access: UserAccess; today: string }) {
  const { profile } = access;
  const me: Me = { id: profile.id, name: profile.full_name || profile.email, noteColor: profile.note_color };
  const tasks = time("dashboard:tasks", async () => loadMyTasks(await createClient(), me.id, today));
  const panels = {
    arrival: Arrival({ me: me.id, today }),
    summary: Summary({ tasks, today }),
    list: MyTaskList({ tasks, me, today, canAssignOthers: access.canManageUsers || access.isTeamLead, teamOnly: !access.canManageUsers }),
    agenda: MyAgenda({ tasks, today }),
    reports: access.canViewReports ? TeamReports({ access, today }) : null,
    unread: Unread({ me: me.id }),
    activity: MyActivity({ me: me.id }),
  };
  const day = YourDay({ me: me.id, today, arrival: panels.arrival });
  await Promise.race([
    Promise.allSettled([day, ...Object.values(panels)]),
    new Promise((resolve) => setTimeout(resolve, PANEL_WAIT_MS)),
  ]);

  return (
    <div className="studio-grid is-mine">
      {/* First in the page, so it also comes first on a phone; on a wide screen
          the grid seats it at the top of the right column. */}
      <Suspense fallback={<Waiting className="studio-day-area h-[330px]" label="Loading your day" />}>
        {day}
      </Suspense>
      <div className="studio-left">
        <Suspense fallback={<Waiting className="h-[430px]" label="Loading your tasks" />}>
          {panels.summary}
        </Suspense>
        <div className="studio-bottom">
          <Suspense fallback={<Waiting className="h-72" />}>
            {panels.list}
          </Suspense>
          <Suspense fallback={<Waiting className="h-72" />}>
            {panels.agenda}
          </Suspense>
        </div>
      </div>
      <aside className="studio-rail">
        {access.canViewReports && (
          <Suspense fallback={<Waiting className="h-40" />}>
            {panels.reports}
          </Suspense>
        )}
        <Suspense fallback={<Waiting className="h-32" />}>
          {panels.unread}
        </Suspense>
        <Suspense fallback={<Waiting className="h-40" />}>
          {panels.activity}
        </Suspense>
      </aside>
    </div>
  );
}

const Waiting = ({ className, label }: { className: string; label?: string }) => (
  <div className={`animate-pulse rounded-3xl bg-card ${className}`} aria-hidden={!label} aria-label={label} role={label ? "status" : undefined} />
);

/* ---------------------------------------------------------------- your day */

async function YourDay({ me, today, arrival }: { me: string; today: string; arrival: ReturnType<typeof Arrival> }) {
  const lookup = await time("dashboard:report", async () => loadMyEod(await createClient(), me, today));
  const sent = lookup.state === "ok" && !!lookup.report;
  const sunday = isSunday(today);
  const closed = (minutesInTZ(new Date().toISOString()) ?? 0) >= WORK_END_MIN;
  const status = lookup.state === "failed" ? "Report unknown" : sent ? "Report sent" : sunday ? "Optional today" : "Report pending";
  return (
    <section data-m="card" id="your-day" className="studio-day studio-day-area" aria-labelledby="your-day-title">
      <div className="studio-day-facts">
        <div className="studio-label">
          <span className="studio-icon">
            <ClockIcon className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <strong id="your-day-title" role="heading" aria-level={2}>Your day</strong>
            <small>End-of-day report</small>
          </span>
          <span className="studio-state bg-white/12">{status}</span>
        </div>
        <Suspense fallback={<b aria-hidden="true">&nbsp;</b>}>
          {arrival}
        </Suspense>
        <span className="studio-clock">
          {sunday
            ? "Sunday, no report due"
            : sent
              ? "Report in for today"
              : closed && lookup.state === "ok"
                ? "Was due at 6:00 PM IST. You can still send it."
                : "Report due by 6:00 PM IST"}
        </span>
      </div>
      <EodNoteForm date={today} lookup={lookup} tone="dark" />
    </section>
  );
}

async function Arrival({ me, today }: { me: string; today: string }) {
  const db = await createClient();
  const { data, error } = await time("dashboard:arrival", () =>
    db.from("activity_logs").select("first_seen_at").eq("employee_id", me).eq("date", today).maybeSingle(),
  );
  const at = data?.first_seen_at as string | undefined;
  const late = at && !isSunday(today) && (minutesInTZ(at) ?? 0) > WORK_START_MIN;
  return (
    <div>
      {at && <b>{formatClockTZ(at)}</b>}
      <small>
        {error ? "Arrival time unavailable" : !at ? "Your day starts here" : late ? "Arrived, after 10:00 AM" : "Arrived"}
      </small>
    </div>
  );
}

/* ----------------------------------------------------------------- summary */

const deadlineText = (deadline: string | null, today: string) => {
  const days = daysUntil(deadline);
  if (days === null) return null;
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  return days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due ${formatDayShort(deadline!, today)}`;
};
const sender = (t: MyTask, me: string) =>
  t.created_by === me ? null : `From ${(t.creator?.full_name || t.creator?.email || "a teammate").split(/[\s@]+/)[0]}`;

async function Summary({ tasks, today }: { tasks: Promise<MyTasks>; today: string }) {
  const { counts, due } = await tasks;
  const progress = dayProgress(counts);
  const first = due?.[0];
  const weekday = new Date(today + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
  const known = counts.open !== null && counts.done !== null;
  const metrics: Metric[] = [
    ["Open tasks", counts.open ?? "—", counts.open === null ? "Couldn’t load" : "To do and in progress", "/tasks?show=open", TasksIcon],
    ["In progress", counts.running ?? "—", counts.running === null ? "Couldn’t load" : "Being worked on now", "/tasks?show=in_progress", ClockIcon],
    ["Done today", counts.done ?? "—", counts.done === null ? "Couldn’t load" : "Finished since midnight", "/tasks?show=done_today", CheckIcon],
    ["Overdue", counts.late ?? "—", counts.late === null ? "Couldn’t load" : "Past the deadline", "/tasks?show=overdue", CalendarIcon],
  ];
  return (
    <>
      <Hero
        eyebrow={`${weekday} at Studio 23`}
        headline={dayHeadline(counts)}
        feature={
          first && {
            href: "/tasks#task-" + first.id,
            who: first.creator?.full_name || first.creator?.email || "Task",
            title: first.title,
            meta: [first.status === "in_progress" ? "In progress" : "To do", deadlineText(first.deadline, today) ?? "No deadline"].join(" · "),
          }
        }
        ring={{
          href: "/tasks",
          pct: progress?.pct ?? 0,
          value: progress ? `${progress.done} of ${progress.total}` : "—",
          label: "Today’s progress",
          name: progress
            ? `Today’s progress: ${progress.done} of ${progress.total} tasks finished`
            : known ? "Today’s progress: no tasks yet" : "Today’s progress is unavailable",
        }}
      />
      <Metrics items={metrics} />
    </>
  );
}

/* ------------------------------------------------------------------- tasks */

async function MyTaskList({ tasks, me, today, canAssignOthers, teamOnly }: { tasks: Promise<MyTasks>; me: Me; today: string; canAssignOthers: boolean; teamOnly: boolean }) {
  const { counts, list } = await tasks;
  const more = (counts.open ?? 0) - (list?.length ?? 0);
  return (
    <section data-m="card">
      <Heading
        title="My tasks"
        subtitle={counts.open === null ? "Open your board" : `${counts.open} open${counts.running ? ` · ${counts.running} in progress` : ""}`}
        href="/tasks"
        icon={<TasksIcon className="size-3.5" />}
      />
      <QuickAdd me={me} canAssignOthers={canAssignOthers} teamOnly={teamOnly} />
      {!list && <Unavailable />}
      {list?.length === 0 && <small>Nothing open. What you add lands on your board.</small>}
      <ul>
        {list?.map((t) => (
          <TaskRow
            key={t.id}
            id={t.id}
            title={t.title}
            dotClass={noteColor(t.color, me.noteColor)}
            to={t.status === "in_progress" ? "done" : "in_progress"}
            actionLabel={t.status === "in_progress" ? "Mark done" : "Start"}
            meta={[sender(t, me.id), deadlineText(t.deadline, today)].filter(Boolean).join(" · ") || null}
          />
        ))}
      </ul>
      {more > 0 && list && <Link prefetch={false} href="/tasks?show=open" className="studio-more">{more} more on your board</Link>}
    </section>
  );
}

/* ------------------------------------------------------------------ agenda */

async function MyAgenda({ tasks, today }: { tasks: Promise<MyTasks>; today: string }) {
  const db = await createClient();
  const [{ due }, events] = await Promise.all([
    tasks,
    time("dashboard:events", () =>
      db.from("calendar_events").select("title,event_time", { count: "exact" })
        .eq("event_date", today).order("event_time").limit(3),
    ),
  ]);
  const dated = (due ?? []).filter((t) => t.deadline);
  const items: AgendaItem[] = [
    ...(events.data ?? []).map((e) => ({
      when: e.event_time?.slice(0, 5) || "All day",
      title: e.title,
      meta: "Calendar",
      href: "/calendar/" + today,
    })),
    ...dated.map((t) => ({
      when: t.deadline! < today ? "Overdue" : t.deadline === today ? "Today" : formatDayShort(t.deadline!, today),
      title: t.title,
      meta: t.status === "in_progress" ? "In progress" : "To do",
      href: "/tasks#task-" + t.id,
      tone: t.deadline! < today ? ("late" as const) : t.deadline === today ? ("today" as const) : undefined,
    })),
  ].slice(0, 5);
  if (!isSunday(today))
    items.push({ when: "6:00 PM", title: "End-of-day report closes", meta: "Your report", href: "#your-day", tone: "today" });
  return (
    <section data-m="card">
      <Heading
        title="Today’s agenda"
        subtitle={events.error ? "Your calendar and deadlines" : `${events.count ?? 0} on the calendar today`}
        href="/calendar"
        icon={<CalendarIcon className="size-3.5" />}
      />
      {(events.error || !due) && <Unavailable />}
      <Agenda items={items} />
      {!items.length && !events.error && due && <small>Nothing scheduled today.</small>}
    </section>
  );
}

/* ------------------------------------------------------------------- right */

type UnreadRow = { conversation_id: string; unread: number };
type ChatRow = {
  id: string;
  type: "dm" | "group";
  name: string | null;
  conversation_participants: { profiles: { full_name: string | null; email: string; avatar_path: string | null } | null }[];
};

/** Who is waiting on you. The sidebar already previews the messages themselves,
 *  so this names the three busiest chats and how many are unread in each. */
async function Unread({ me }: { me: string }) {
  const db = await createClient();
  const { data, error } = await time("dashboard:unread", () => db.rpc("unread_counts"));
  const rows = ((data ?? []) as UnreadRow[]).map((r) => ({ id: r.conversation_id, n: Number(r.unread) })).sort((a, b) => b.n - a.n);
  const total = rows.reduce((n, r) => n + r.n, 0);
  const top = rows.slice(0, 3);
  // Only the three shown are looked up, each with just the other person.
  const chats = top.length
    ? await time("dashboard:unread-names", () =>
        db.from("conversations")
          .select("id, type, name, conversation_participants(profiles(full_name, email, avatar_path))")
          .in("id", top.map((r) => r.id))
          .neq("conversation_participants.profile_id", me)
          .limit(1, { referencedTable: "conversation_participants" }),
      )
    : null;
  const byId = new Map(((chats?.data ?? []) as unknown as ChatRow[]).map((c) => [c.id, c]));
  return (
    <section data-m="card" className="studio-people">
      <Heading
        title="Unread messages"
        subtitle={error ? "Open chat" : total ? `${total} in ${rows.length} chat${rows.length === 1 ? "" : "s"}` : "All read"}
        href="/chat"
        icon={<ChatIcon className="size-3.5" />}
      />
      {error || chats?.error ? <Unavailable /> : !total && <small>You’re all caught up.</small>}
      {!chats?.error && top.map(({ id, n }) => {
        const c = byId.get(id);
        const other = c?.type === "dm" ? c.conversation_participants[0]?.profiles : null;
        const name = (c?.type === "group" ? c.name : other?.full_name || other?.email) || "Chat";
        return (
          <Link prefetch={false} key={id} href={`/chat?c=${id}`} className="studio-person">
            <Avatar name={name} path={other?.avatar_path ?? null} className="size-[34px] rounded-full" fallbackClassName="bg-inv text-on-inv text-xs font-bold" />
            <strong className="min-w-0 flex-1 truncate">{name}</strong>
            <span className="studio-state bg-brand text-white">{n} new</span>
          </Link>
        );
      })}
    </section>
  );
}

async function MyActivity({ me }: { me: string }) {
  const db = await createClient();
  const { data, error } = await time("dashboard:activity", () =>
    db.from("task_activity").select("id,task_title,action,to_status,created_at")
      .eq("actor_id", me).order("created_at", { ascending: false }).limit(5),
  );
  return (
    <section data-m="card" className="studio-people">
      <Heading title="Activity" subtitle="What you just did" href="/tasks" icon={<ActivityIcon className="size-3.5" />} />
      {(data ?? []).map((a) => <Activity key={a.id} who="You" entry={a} />)}
      {error ? <Unavailable /> : !data?.length && <small>No task changes yet.</small>}
    </section>
  );
}
