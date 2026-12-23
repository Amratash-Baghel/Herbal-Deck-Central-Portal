import type { SupabaseClient } from "@supabase/supabase-js";
import { dayRangeUTC } from "@/lib/time";
import type { TaskStatus } from "@/lib/types";

/** One open task as the dashboard previews it. */
export type MyTask = {
  id: string;
  title: string;
  status: TaskStatus;
  created_by: string;
  deadline: string | null;
  color: string | null;
  creator: { full_name: string | null; email: string } | null;
};
/** A total that could not be read is null ("unavailable"), never 0. */
export type MyCounts = {
  open: number | null;
  running: number | null;
  done: number | null;
  late: number | null;
};
export type MyTasks = {
  counts: MyCounts;
  /** Running first, then the nearest deadline. */
  list: MyTask[] | null;
  /** Nearest deadline first. */
  due: MyTask[] | null;
};

const COLUMNS =
  "id,title,status,created_by,deadline,color,creator:profiles!tasks_created_by_fkey(full_name,email)";

/**
 * The signed-in person's own tasks: exact totals counted by the database and two
 * short previews, so the size of someone's board never reaches the page. The
 * totals are the same four lists /tasks?show=… opens (lib/task-filter.ts).
 */
export async function loadMyTasks(db: SupabaseClient, me: string, today: string): Promise<MyTasks> {
  const { startISO, endISO } = dayRangeUTC(today);
  const mine = (columns: string, options?: { count: "exact"; head?: true }) =>
    db.from("tasks").select(columns, options).eq("assigned_to", me).eq("archived", false);

  const total = { count: "exact", head: true } as const;

  const [due, list, running, late, done] = await Promise.all([
    mine(COLUMNS, { count: "exact" }).neq("status", "done")
      .order("deadline", { nullsFirst: false }).order("status", { ascending: false }).order("id").limit(5),
    // The status enum runs todo, in_progress, done: descending puts running first.
    mine(COLUMNS).in("status", ["todo", "in_progress"])
      .order("status", { ascending: false }).order("deadline", { nullsFirst: false }).order("id").limit(5),
    mine("id", total).eq("status", "in_progress"),
    mine("id", total).neq("status", "done").lt("deadline", today),
    mine("id", total).eq("status", "done").gte("completed_at", startISO).lt("completed_at", endISO),
  ]);
  const count = (r: { count: number | null; error: unknown }) => (r.error ? null : r.count);
  const rows = (r: { data: unknown; error: unknown }) => (r.error ? null : (r.data as MyTask[]));
  return {
    counts: { open: count(due), running: count(running), done: count(done), late: count(late) },
    list: rows(list),
    due: rows(due),
  };
}

const tasks = (n: number) => `${n} task${n === 1 ? "" : "s"}`;

/** "You finished 4 tasks today. 6 are open, including 2 overdue." */
export function dayHeadline({ open, done, late }: MyCounts): string {
  if (open === 0 && done === 0) return "Nothing on your list yet. Add a task to get started.";
  const first =
    done === null ? "" : done ? `You finished ${tasks(done)} today.` : "Nothing finished yet today.";
  if (open === null) return first || "Your task numbers couldn’t be loaded.";
  if (open === 0) return `${first} Nothing left open.`.trim();
  const overdue = !late
    ? ""
    : late >= open
      ? open === 1 ? " and overdue" : ", all overdue"
      : `, including ${late} overdue`;
  return `${first} ${done ? open : tasks(open)} ${open === 1 ? "is" : "are"} open${overdue}.`.trim();
}

/** Today's workload: finished today out of finished today plus still open. */
export function dayProgress({ open, done }: MyCounts): { done: number; total: number; pct: number } | null {
  if (open === null || done === null || open + done === 0) return null;
  return { done, total: open + done, pct: Math.round((100 * done) / (open + done)) };
}
