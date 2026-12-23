import type { Task } from "./types";

/** The personal lists the dashboard's four cards open: /tasks?show=<key>. */
export const TASK_FILTERS = {
  open: { label: "Open", empty: "You have no open tasks." },
  in_progress: { label: "In progress", empty: "You have nothing in progress." },
  done_today: { label: "Done today", empty: "You haven't finished a task yet today." },
  overdue: { label: "Overdue", empty: "You have no overdue tasks." },
};
export type TaskFilter = keyof typeof TASK_FILTERS;

/** The filter named in the address, or null for none or an unknown one. */
export function taskFilter(value: string | null): TaskFilter | null {
  return value && Object.hasOwn(TASK_FILTERS, value) ? (value as TaskFilter) : null;
}

/** The IST calendar day of an instant; IST is a fixed +05:30. Inline so the plain Node tests can load this file. */
const istDay = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);

/** Same definitions as the dashboard's counts: assigned to me, not archived, days in IST. */
export function inTaskFilter(
  task: Pick<Task, "status" | "assigned_to" | "archived" | "deadline" | "completed_at">,
  filter: TaskFilter,
  me: string,
  todayISO: string,
): boolean {
  if (task.assigned_to !== me || task.archived) return false;
  switch (filter) {
    case "open":
      return task.status !== "done";
    case "in_progress":
      return task.status === "in_progress";
    case "overdue":
      return task.status !== "done" && task.deadline !== null && task.deadline < todayISO;
    case "done_today":
      return (
        task.status === "done" &&
        task.completed_at !== null &&
        istDay(task.completed_at) === todayISO
      );
  }
}
