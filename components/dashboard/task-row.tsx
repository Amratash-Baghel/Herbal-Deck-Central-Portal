"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { moveTask } from "@/app/(dashboard)/tasks/actions";
import type { TaskStatus } from "@/lib/types";

/**
 * One open task on the dashboard, with the single action that moves it forward:
 * "Start" for something waiting, "Mark done" for something in progress. The
 * dashboard only ever lists tasks assigned to the signed-in person, so the
 * assignee check inside `moveTask` always passes here.
 *
 * The button is always visible and sized for a thumb rather than revealed on
 * hover — on a phone there is no hover, and this is the one control that makes
 * the row worth reading.
 *
 * `moveTask` revalidates, so its response already carries the re-rendered
 * dashboard — no router.refresh() (which rendered it a second time).
 */
export function TaskRow({ id, title, dotClass, to, actionLabel, meta }: {
  id: string; title: string;
  /** Sticky-note classes from `noteColor()` — the same hue the board uses. */
  dotClass: string; to: TaskStatus; actionLabel: string;
  meta?: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run() {
    setError(null);
    startTransition(async () => {
      // Caught here: a dropped connection would otherwise replace the whole page,
      // and with it a report someone is still writing.
      const res = await moveTask(id, to).catch(() => null);
      if (!res?.ok) setError(res?.error ?? "Could not update this task. Try again.");
    });
  }

  return (
    <li className="studio-row">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full border ${dotClass}`} aria-hidden="true" />
      <Link prefetch={false} href={`/tasks#task-${id}`} title={title} className="min-w-0 flex-1 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="block truncate">{title}</span>
        {(error || meta) && (
          <span role={error ? "alert" : undefined} className={`block truncate text-xs font-normal ${error ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
            {error ?? meta}
          </span>
        )}
      </Link>
      <button type="button" onClick={run} disabled={pending} aria-label={`${actionLabel}: ${title}`}
        className="shrink-0 touch-manipulation rounded-full border px-3.5 py-2 max-md:py-3 text-xs font-semibold transition-colors hover:border-inv hover:bg-inv hover:text-on-inv focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
        {pending ? "Saving…" : actionLabel}
      </button>
    </li>
  );
}
