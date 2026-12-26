"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { CheckIcon, PlusIcon } from "@/components/icons";
import { TaskDetailDialog } from "@/components/tasks/task-detail-dialog";
import { createTask } from "@/app/(dashboard)/tasks/actions";
import { createClient } from "@/lib/supabase/client";
import type { UpdateTaskInput } from "@/app/(dashboard)/tasks/actions";
import type { DeptRef, Person } from "@/components/tasks/types";

/**
 * One field, one Enter, task on your list. `createTask` already defaults the
 * assignee to the signed-in person and the department to their first one, so
 * a title is the only thing worth asking for on the fast path.
 *
 * The + beside it opens the same full form the board uses — description,
 * colour, deadline, assignee — carrying whatever has been typed so far. The
 * people and departments that form needs are only fetched when it opens, so
 * the dashboard's own render path stays clear of queries nobody may need.
 *
 * Renders as the first line of the dashboard's "My tasks" card.
 *
 * No router.refresh() after creating: `createTask` calls revalidatePath, and
 * a revalidating Server Action already sends the re-rendered dashboard back in
 * its own response. Refreshing on top rendered the whole dashboard twice.
 */
export function QuickAdd({
  me,
  canAssignOthers,
  teamOnly = false,
  compact = false,
  invoice = false,
}: {
  compact?: boolean;
  /** Owners also get the shortcut to a new invoice. */
  invoice?: boolean;
  me: Person;
  canAssignOthers: boolean;
  /** Team leads: their own departments' people and the other leads, as on the board. */
  teamOnly?: boolean;
}) {
  const [title, setTitle] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [options, setOptions] = useState<{
    assignable: Person[];
    departments: DeptRef[];
  } | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || pending) return;
    setError(null);
    startTransition(async () => {
      const res = await createTask({ title: trimmed }).catch(() => null);
      if (res?.ok) {
        setTitle("");
      } else {
        setError(res?.error ?? "Could not confirm that task. Check your list before adding it again.");
      }
    });
  }

  // The dialog reads `departments[0]` once on mount, so load before opening
  // rather than letting it mount against an empty list.
  async function openFull() {
    if (opening) return;
    if (options) {
      setOpening(true);
      return;
    }
    setOpening(true);
    setError(null);
    const supabase = createClient();

    const [membership, roster] = await Promise.all([
      supabase.from("profile_departments").select("department_id, departments(id,name,slug)").eq("profile_id", me.id),
      canAssignOthers
        ? supabase.from("profiles").select("id, full_name, email, note_color, role, profile_departments(department_id)")
          .is("deactivated_at", null).order("full_name", { nullsFirst: false })
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (membership.error || roster.error) {
      setOpening(false);
      setError("Could not load the task form. Try again.");
      return;
    }
    const depts = (membership.data ?? []).flatMap(row => row.departments ?? [])
      .sort((a,b) => a.name.localeCompare(b.name));
    const mine = new Set((membership.data ?? []).map((row) => row.department_id));
    const people = roster.data?.filter(
      (p) =>
        !teamOnly || p.id === me.id || p.role === "team_lead" ||
        p.profile_departments.some((d) => mine.has(d.department_id)),
    );
    setOptions({
      departments: (depts ?? []) as DeptRef[],
      assignable: people
        ? (
            people as {
              id: string;
              full_name: string | null;
              email: string;
              note_color: string | null;
            }[]
          ).map((p) => ({ id: p.id, name: p.full_name || p.email, noteColor: p.note_color }))
        : [me],
    });
  }

  async function create(patch: UpdateTaskInput) {
    const res = await createTask({
      title: patch.title ?? "",
      description: patch.description ?? undefined,
      departmentId: patch.departmentId,
      assignedTo: patch.assignedTo,
      deadline: patch.deadline,
      color: patch.color,
    });
    if (res.ok) {
      setTitle("");
    }
    return res;
  }

  return (
    <>
      {compact ? (
        <div className="flex flex-wrap items-center justify-end gap-2 text-[12.5px]">
          {error && <span role="alert">{error}</span>}
          <button
            type="button"
            className="inline-flex h-[34px] items-center gap-2 rounded-full border bg-card max-md:h-11 px-4 font-medium transition hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={openFull}
            disabled={opening && !options}
          >
            <CheckIcon className="size-3.5" />
            {opening && !options ? "Loading…" : "New task"}
          </button>
          {invoice && <Link prefetch={false}
            className="inline-flex h-[34px] items-center gap-2 rounded-full bg-inv px-[18px] font-semibold text-on-inv transition hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href="/billing/generate"
            aria-label="Create an invoice"
            title="Create an invoice"
          >
            <PlusIcon className="size-3.5" />
            Create
          </Link>}
        </div>
      ) : <form onSubmit={submit}>
        <div className="mb-1 flex items-center gap-2 rounded-full border bg-soft/60 py-1 pl-4 pr-1.5 focus-within:ring-2 focus-within:ring-ring">
          <input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setError(null);
            }}
            placeholder="Add something to your list"
            aria-label="Add a task"
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground"
          />
          {title.trim() && (
            <button
              type="submit"
              disabled={pending}
              className="shrink-0 touch-manipulation rounded-full bg-primary px-3 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-60"
            >
              {pending ? "Adding…" : "Add"}
            </button>
          )}
          <button
            type="button"
            onClick={openFull}
            disabled={opening && !options}
            aria-label="Add a task with details"
            title="Description, colour, deadline, who it goes to"
            className="inline-flex h-9 w-9 shrink-0 touch-manipulation items-center justify-center rounded-full text-muted-foreground transition hover:bg-accent hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <PlusIcon className="h-4 w-4" />
          </button>
        </div>
        {error && <p role="alert" className="px-4 pb-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
      </form>}

      {opening && options && (
        <TaskDetailDialog
          editable
          canReassign={canAssignOthers}
          assignable={options.assignable}
          departments={options.departments}
          creatorName={me.name}
          canDelete={false}
          meId={me.id}
          initialTitle={title.trim()}
          onClose={() => setOpening(false)}
          onSave={create}
        />
      )}
    </>
  );
}
