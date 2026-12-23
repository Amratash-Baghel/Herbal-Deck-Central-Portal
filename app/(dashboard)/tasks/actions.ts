"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { validEodNote, writeEod, type EodSaveResult } from "@/lib/eod";
import { getUserAccess } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { notifyUsers } from "@/lib/notifications";
import { localDateISO } from "@/lib/time";
import { sanitizeRichText } from "@/lib/rich-text";
import { NOTE_COLORS } from "@/lib/tasks";
import type { Task, TaskStatus } from "@/lib/types";

const NOTE_COLOR_KEYS = new Set(NOTE_COLORS.map((c) => c.key));
/** Validate a note-colour key (or null) so only known colours are stored. */
function cleanColor(color: string | null | undefined): string | null {
  return color && NOTE_COLOR_KEYS.has(color) ? color : null;
}

/**
 * Server Actions for Tasks & Reporting.
 *
 * Everything runs through the RLS-scoped anon client, so the database is the
 * authority on who may create, see, move, and edit a task (own / assigned /
 * department / manager). The only elevation is raising an assignment
 * notification for another person, which goes through the service-role-backed
 * notifications helper. Activity logging and completed_at are handled by
 * database triggers, so the log can't drift from reality.
 */

export interface TaskResult {
  ok: boolean;
  error?: string;
  task?: Task;
}

function displayName(p: { full_name: string | null; email: string }): string {
  return p.full_name || p.email;
}

/**
 * May `access` assign a task to `target`? Self / unassigned is always allowed;
 * admins + HR can assign to anyone; team leads only to people who share one of
 * their departments. Mirrors the `can_assign_to()` SQL used by RLS.
 */
async function canAssignTo(
  access: Awaited<ReturnType<typeof getUserAccess>>,
  supabase: Awaited<ReturnType<typeof createClient>>,
  target: string | null | undefined,
): Promise<boolean> {
  if (!access) return false;
  if (!target || target === access.profile.id) return true;
  if (access.canManageUsers) return true;
  if (access.isTeamLead) {
    // Another department's team lead (the database also stops a lead who
    // received a task from passing it on to a third department).
    const { data: lead } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", target)
      .eq("role", "team_lead")
      .is("deactivated_at", null)
      .maybeSingle();
    if (lead) return true;
  }
  if (access.isTeamLead && access.departmentIds.length > 0) {
    const { data } = await supabase
      .from("profile_departments")
      .select("profile_id")
      .eq("profile_id", target)
      .in("department_id", access.departmentIds)
      .limit(1)
      .maybeSingle();
    return Boolean(data);
  }
  return false;
}

/**
 * Notify an assignee (when it's someone other than the actor). Sent after the
 * response (`after()`), so the actor's save isn't held up by a write that is
 * only for someone else — notifyUsers never fails the action either way.
 */
function notifyAssignee(
  assigneeId: string | null | undefined,
  actor: { id: string; full_name: string | null; email: string },
  taskId: string,
  title: string,
) {
  if (!assigneeId || assigneeId === actor.id) return;
  after(() =>
    notifyUsers([
      {
        recipientId: assigneeId,
        type: "task_assigned",
        title: `${displayName(actor)} assigned you a task`,
        body: title,
        link: "/tasks",
        data: { taskId },
      },
    ]),
  );
}

/**
 * The department a new task belongs to: an explicit one the caller actually
 * belongs to, else their first. Mirrors the department check in the tasks
 * INSERT policy so a bad pick fails here with a readable message. The caller's
 * memberships already came with their profile (getUserAccess), so this reads
 * them from there instead of querying profile_departments again.
 */
function resolveDepartment(
  access: NonNullable<Awaited<ReturnType<typeof getUserAccess>>>,
  explicit?: string,
): { id: string } | { error: string } {
  if (explicit && !access.isAdmin && !access.departmentIds.includes(explicit)) {
    return { error: "Pick a department you belong to." };
  }
  if (explicit) return { id: explicit };

  const id = access.departmentIds[0];
  return id
    ? { id }
    : { error: "You're not in a department yet — ask an admin to add you." };
}

/**
 * Log something already finished — the line people actually write at 5:30pm.
 *
 * One insert instead of create → in progress → done, which is what everyone was
 * clicking through three times per line. `completed_at` is set here on purpose:
 * the `tasks_touch` trigger only fires BEFORE UPDATE, and `eod_summary` counts
 * completions by `completed_at`, so an insert that left it null would file an
 * end-of-day report reading zero. `started_at` stays null — a line written
 * after the fact was never "started" in the app.
 */
export async function logDone(title: string): Promise<TaskResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };

  const trimmed = title.trim();
  if (!trimmed) return { ok: false, error: "Write what you finished." };
  if (trimmed.length > 200) return { ok: false, error: "Keep it under 200 characters." };

  const supabase = await createClient();
  const dept = resolveDepartment(access);
  if ("error" in dept) return { ok: false, error: dept.error };

  const { data, error } = await supabase
    .from("tasks")
    .insert({
      title: trimmed,
      department_id: dept.id,
      created_by: access.profile.id,
      assigned_to: access.profile.id,
      status: "done",
      completed_at: new Date().toISOString(),
    })
    .select("*")
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not save that line." };
  }

  revalidatePath("/dashboard");
  revalidatePath("/tasks");
  return { ok: true, task: data as Task };
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  departmentId?: string;
  assignedTo?: string | null;
  deadline?: string | null;
  color?: string | null;
}

/**
 * Create a task. Defaults to the creator's first department and self-assignment
 * for the one-tap sticky-note flow; a fuller create can pass the other fields.
 */
export async function createTask(input: CreateTaskInput): Promise<TaskResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };

  const title = (input.title ?? "").trim();
  if (!title) return { ok: false, error: "Give the task a title." };
  if (title.length > 200) return { ok: false, error: "Title is too long." };

  const supabase = await createClient();

  const dept = resolveDepartment(access, input.departmentId);
  if ("error" in dept) return { ok: false, error: dept.error };
  const departmentId = dept.id;

  const assignedTo =
    input.assignedTo === undefined ? access.profile.id : input.assignedTo;

  if (!(await canAssignTo(access, supabase, assignedTo))) {
    return {
      ok: false,
      error: access.isTeamLead
        ? "You can only assign tasks to people in your department."
        : "Only team leads and managers can assign tasks to others.",
    };
  }

  const { data, error } = await supabase
    .from("tasks")
    .insert({
      title,
      description: sanitizeRichText(input.description) || null,
      department_id: departmentId,
      created_by: access.profile.id,
      assigned_to: assignedTo,
      deadline: input.deadline || null,
      color: cleanColor(input.color),
      status: "todo",
    })
    .select("*")
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not create the task." };
  }

  notifyAssignee(assignedTo, access.profile, data.id, title);
  revalidatePath("/tasks");
  return { ok: true, task: data as Task };
}

/**
 * Move a task to a new column (status). The assignee, a manager, or the
 * department's team lead may move it — the creator can put one in someone's
 * To Do but not move it on for them. An unassigned task may be moved by
 * whoever has edit access (typically the creator). Mirrors the rule the
 * `tasks_enforce_rules` trigger enforces in the database (migration 0015).
 */
export async function moveTask(
  taskId: string,
  status: TaskStatus,
): Promise<TaskResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { data: current } = await supabase
    .from("tasks")
    .select("assigned_to, department_id")
    .eq("id", taskId)
    .single();
  if (!current) return { ok: false, error: "Task not found." };

  const canMove =
    access.canManageUsers ||
    current.assigned_to === null ||
    current.assigned_to === access.profile.id ||
    (access.isTeamLead && access.departmentIds.includes(current.department_id));
  if (!canMove) {
    return { ok: false, error: "Only the assignee can move this task." };
  }

  const { data, error } = await supabase
    .from("tasks")
    .update({ status })
    .eq("id", taskId)
    .select("*")
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not move the task." };
  }
  revalidatePath("/tasks");
  return { ok: true, task: data as Task };
}

export interface UpdateTaskInput {
  title?: string;
  description?: string | null;
  assignedTo?: string | null;
  departmentId?: string;
  deadline?: string | null;
  color?: string | null;
}

/** Edit a task's details (creator / assignee / manager, enforced by RLS). */
export async function updateTask(
  taskId: string,
  input: UpdateTaskInput,
): Promise<TaskResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();

  // Load the current row so we can enforce the assignment rules.
  const { data: current } = await supabase
    .from("tasks")
    .select("assigned_to, status")
    .eq("id", taskId)
    .single();
  if (!current) return { ok: false, error: "Task not found." };

  const patch: Record<string, unknown> = {};
  if (input.title !== undefined) {
    const t = input.title.trim();
    if (!t) return { ok: false, error: "Title can't be empty." };
    patch.title = t;
  }
  if (input.description !== undefined) {
    patch.description = sanitizeRichText(input.description) || null;
  }
  if (input.color !== undefined) {
    patch.color = cleanColor(input.color);
  }
  if (input.assignedTo !== undefined) {
    const changing =
      (current.assigned_to ?? null) !== (input.assignedTo ?? null);
    // A completed task's assignee is locked.
    if (changing && current.status === "done") {
      return { ok: false, error: "A completed task cannot be reassigned." };
    }
    // The new assignee must be someone the caller may assign to (self /
    // team-lead's department / manager anyone).
    if (changing && !(await canAssignTo(access, supabase, input.assignedTo))) {
      return {
        ok: false,
        error: access.isTeamLead
          ? "You can only assign tasks to people in your department."
          : "Only team leads and managers can assign tasks to others.",
      };
    }
    patch.assigned_to = input.assignedTo;
  }
  if (input.deadline !== undefined) patch.deadline = input.deadline || null;
  if (input.departmentId !== undefined) {
    if (!access.isAdmin && !access.departmentIds.includes(input.departmentId)) {
      return { ok: false, error: "Pick a department you belong to." };
    }
    patch.department_id = input.departmentId;
  }

  if (Object.keys(patch).length === 0) return { ok: false, error: "Nothing to update." };

  const { data, error } = await supabase
    .from("tasks")
    .update(patch)
    .eq("id", taskId)
    .select("*")
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not update the task." };
  }

  if (input.assignedTo !== undefined) {
    notifyAssignee(input.assignedTo, access.profile, data.id, data.title);
  }
  revalidatePath("/tasks");
  return { ok: true, task: data as Task };
}

export interface ActionResult {
  ok: boolean;
  error?: string;
}

/** Archive a task (hides it from the board; kept for reporting). */
export async function archiveTask(taskId: string): Promise<ActionResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("tasks")
    .update({ archived: true })
    .eq("id", taskId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tasks");
  return { ok: true };
}

/**
 * Bring an archived task back onto the board. Completed tasks are archived off
 * the board after a week by the nightly cron; this is how one comes back when
 * it turns out it wasn't finished. Same rule as moving: managers, the assignee,
 * or an unassigned task.
 */
export async function restoreTask(
  taskId: string,
  status: TaskStatus,
): Promise<TaskResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };

  const supabase = await createClient();
  const { data: current } = await supabase
    .from("tasks")
    .select("assigned_to")
    .eq("id", taskId)
    .single();
  if (!current) return { ok: false, error: "Task not found." };

  const canRestore =
    access.canManageUsers ||
    current.assigned_to === null ||
    current.assigned_to === access.profile.id;
  if (!canRestore) {
    return { ok: false, error: "Only the assignee can restore this task." };
  }

  const { data, error } = await supabase
    .from("tasks")
    .update({ archived: false, status })
    .eq("id", taskId)
    .select("*")
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not restore the task." };
  }
  revalidatePath("/tasks");
  return { ok: true, task: data as Task };
}

export interface BulkResult {
  ok: boolean;
  error?: string;
  /** The tasks that were successfully updated (for optimistic UI reconciliation). */
  tasks?: Task[];
  /** How many were skipped because the caller couldn't act on them. */
  skipped?: number;
}

/**
 * Move several tasks to a column with one update. Who may move a task is part of
 * the update's own filter (the same rule as moveTask and the database trigger),
 * so it is decided when the row is written: tasks the caller can't move are
 * skipped, while a database error fails the batch and says so.
 */
export async function bulkMoveTasks(
  taskIds: string[],
  status: TaskStatus,
): Promise<BulkResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };
  const ids = [...new Set(taskIds)].filter(Boolean);
  if (ids.length === 0) return { ok: false, error: "Nothing selected." };
  if (ids.length > 200) return { ok: false, error: "Move up to 200 tasks at a time." };

  const supabase = await createClient();
  let update = supabase.from("tasks").update({ status }).in("id", ids);
  if (!access.canManageUsers) {
    const mine = ["assigned_to.is.null", `assigned_to.eq.${access.profile.id}`];
    if (access.isTeamLead && access.departmentIds.length > 0) {
      mine.push(`department_id.in.(${access.departmentIds.join(",")})`);
    }
    update = update.or(mine.join(","));
  }
  const { data, error } = await update.select("*");
  if (error) return { ok: false, error: "Could not move the tasks. Nothing was changed; try again." };

  revalidatePath("/tasks");
  return { ok: true, tasks: data as Task[], skipped: ids.length - data.length };
}

/**
 * Archive several tasks at once. RLS confines the update to tasks the caller may
 * edit (creator / assignee / manager / department lead), so unauthorised rows
 * are silently left alone.
 */
export async function bulkArchiveTasks(taskIds: string[]): Promise<BulkResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };
  const ids = [...new Set(taskIds)].filter(Boolean);
  if (ids.length === 0) return { ok: false, error: "Nothing selected." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .update({ archived: true })
    .in("id", ids)
    .select("id");
  if (error) return { ok: false, error: error.message };

  revalidatePath("/tasks");
  return { ok: true, skipped: ids.length - (data?.length ?? 0) };
}

/** Delete a task — only its creator, never anyone else's (enforced by RLS too). */
export async function deleteTask(taskId: string): Promise<ActionResult> {
  const access = await getUserAccess();
  if (!access) return { ok: false, error: "You are not signed in." };
  const supabase = await createClient();

  const { data: current } = await supabase
    .from("tasks")
    .select("created_by")
    .eq("id", taskId)
    .single();
  if (!current) return { ok: false, error: "Task not found." };
  if (current.created_by !== access.profile.id) {
    return { ok: false, error: "You can only delete tasks you created." };
  }

  const { error } = await supabase.from("tasks").delete().eq("id", taskId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/tasks");
  return { ok: true };
}

/**
 * Save (finalise) today's EOD report: snapshot the activity counts and store the
 * optional note. One row per employee per day.
 *
 * `date` is the day the note was written for; `basedOn` is the save time of the
 * report the person was looking at (null or missing = they saw none). Either one out
 * of date means nothing is written.
 */
export async function saveEodNote(
  note: string,
  opts: { date?: string; basedOn?: string | null } = {},
): Promise<EodSaveResult> {
  if (!validEodNote(note)) return { ok: false, error: "Use a note of up to 10,000 characters." };
  const { date, basedOn } = opts ?? {};
  if (
    (date !== undefined && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))) ||
    (basedOn != null && (typeof basedOn !== "string" || Number.isNaN(Date.parse(basedOn))))
  ) {
    return { ok: false, error: "Something was wrong with that request. Refresh the page and try again." };
  }
  const access = await getUserAccess();
  if (!access || access.isAdmin) return { ok: false, error: "An active employee account is required." };

  const today = localDateISO();
  if (date !== undefined && date !== today) {
    return { ok: false, newDay: true, error: "A new day has started, so nothing was saved." };
  }

  const res = await writeEod(
    await createClient(), access.profile.id, today, note, basedOn ?? null,
    process.env.EOD_ATOMIC_SAVE === "true",
  );
  if (res.state === "conflict") {
    return {
      ok: false,
      error: "Today's report was changed somewhere else, so yours wasn't saved.",
      conflict: { note: res.note, updatedAt: res.updatedAt },
    };
  }
  if (res.state === "failed") {
    console.error("EOD save could not be confirmed");
    return { ok: false, error: "Could not confirm your report. Please try again." };
  }

  revalidatePath("/tasks/reports");
  revalidatePath("/reporting");
  revalidatePath("/dashboard");
  return { ok: true, savedAt: res.at };
}
