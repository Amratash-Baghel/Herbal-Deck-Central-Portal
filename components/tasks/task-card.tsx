"use client";

import { memo, useState, type ReactNode } from "react";
import { noteColor, noteSwatch, adjacentStatus } from "@/lib/tasks";
import { daysUntil, formatDayShort, formatHM } from "@/lib/time";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import { PopoverMenu } from "@/components/popover-menu";
import { RichText } from "@/components/tasks/rich-text";
import type { Task, TaskStatus } from "@/lib/types";
import type { Person } from "@/components/tasks/types";

function initials(name: string): string {
  return name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

function AssigneeDot({ children }: { children: ReactNode }) {
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground text-background ring-2 ring-[var(--badge-color)] text-[10px] font-bold">
      {children}
    </span>
  );
}

function DeadlinePill({ deadline }: { deadline: string | null }) {
  const days = daysUntil(deadline);
  if (days === null) return <span>No deadline</span>;
  let label: string;
  let tone: string;
  if (days < 0) {
    label = `${-days}d overdue`;
    tone = "text-red-700 dark:text-red-300";
  } else if (days === 0) {
    label = "Today";
    tone = "text-amber-700 dark:text-amber-300";
  } else {
    label = days === 1 ? "Tomorrow" : `In ${days}d`;
    tone = "text-muted-foreground";
  }
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${tone}`}>
      {label}
    </span>
  );
}

/**
 * Memoised, and its callbacks take the task id rather than closing over it, so
 * the board can hand every card the SAME function objects. A board holds
 * hundreds of notes; without this, any state change on the board (opening the
 * editor, ticking a checkbox) re-rendered every one of them.
 */
export const TaskCard = memo(function TaskCard({
  task,
  assigneeName,
  viaNames,
  deptName,
  deptSlug,
  todayISO,
  editable,
  assignable,
  assigneeNoteColor,
  selectable = false,
  selected = false,
  linked = false,
  onToggleSelect,
  onOpen,
  onMove,
  onAssign,
}: {
  task: Task;
  assigneeName: string | null;
  /** Team leads the task was handed down through, e.g. "Shreesh Sharma". */
  viaNames?: string | null;
  deptName: string;
  deptSlug: string | null;
  /** Today in the business timezone — so the date stamp renders the same on
   *  the server and the client instead of reading the clock twice. */
  todayISO: string;
  editable: boolean;
  assignable?: Person[];
  /** The assignee's default note-colour key — the note's fallback background. */
  assigneeNoteColor?: string | null;
  /** When true, the card is in multi-select mode: clicking toggles selection. */
  selectable?: boolean;
  selected?: boolean;
  /** The card a /tasks#task-<id> link points at. */
  linked?: boolean;
  onToggleSelect?: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  onMove?: (taskId: string, status: TaskStatus) => void;
  onAssign?: (taskId: string, assigneeId: string | null) => void;
}) {
  const prev = adjacentStatus(task.status, "prev");
  const next = adjacentStatus(task.status, "next");

  const days = daysUntil(task.deadline);
  const overdue = task.status !== "done" && days !== null && days < 0;
  const [dragging, setDragging] = useState(false);


  return (
    <div
      draggable={editable && !!onMove && !selectable}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-studio-task", task.id);
        e.dataTransfer.effectAllowed = "move";
        setDragging(true);
      }}
      onDragEnd={() => setDragging(false)}
      id={`task-${task.id}`}
      data-task-card={task.id}
      title={`Created ${formatDayShort(task.created_at, todayISO)}, ${formatHM(task.created_at)}`}
      style={{ "--badge-color": noteSwatch(noteColor(task.color, assigneeNoteColor, deptSlug)) } as React.CSSProperties}
      className={`group note select-none border p-3.5 ${overdue ? "is-overdue" : ""} ${dragging ? "is-dragging" : ""} ${
        editable && !selectable ? "cursor-grab active:cursor-grabbing" : ""
      } ${selected ? "ring-2 ring-primary" : ""} ${linked ? "outline-2 outline-[#c72129]" : ""}`}
    >
      {selectable && (
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect?.(task.id)}
          aria-label={`Select ${task.title}`}
          className="absolute left-2 top-2 h-4 w-4 accent-primary"
        />
      )}
      <button
        type="button"
        onClick={() => (selectable ? onToggleSelect?.(task.id) : onOpen(task.id))}
        className={`block w-full text-left text-foreground ${selectable ? "pl-6" : ""}`}
      >
        <span className="mb-2 block text-xs font-semibold text-muted-foreground">{deptName}</span>
        <p className="text-[15px] font-medium leading-[1.35]">{task.title}</p>
        {task.description && (
          <RichText
            html={task.description}
            className="note-desc mt-1 line-clamp-2 text-xs text-foreground/70"
          />
        )}
      </button>

      <div className="note-meta mt-2 flex flex-wrap items-center gap-1.5 text-xs text-foreground/75">
        {editable && onAssign && assignable ? (
          <PopoverMenu
            ariaLabel="Assign to"
            width={192}
            buttonClassName="inline-flex items-center gap-1 rounded-full pr-1 text-xs font-medium transition hover:bg-foreground/10"
            button={
              <>
                <AssigneeDot>
                  {assigneeName ? initials(assigneeName) : "+"}
                </AssigneeDot>
                {assigneeName ?? "Assign"}
              </>
            }
          >
            {(close) => (
              <div className="max-h-56 overflow-y-auto py-1">
                <button
                  type="button"
                  onClick={() => {
                    onAssign(task.id, null);
                    close();
                  }}
                  className="block w-full px-3 py-1.5 text-left text-xs text-muted-foreground transition hover:bg-accent"
                >
                  Unassigned
                </button>
                {assignable.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onAssign(task.id, p.id);
                      close();
                    }}
                    className={`block w-full px-3 py-1.5 text-left text-xs transition hover:bg-accent ${
                      p.id === task.assigned_to ? "font-semibold text-primary" : ""
                    }`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            )}
          </PopoverMenu>
        ) : assigneeName ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium">
            <AssigneeDot>{initials(assigneeName)}</AssigneeDot>
            {assigneeName}
          </span>
        ) : (
          <span className="text-[11px] italic text-foreground/50">Unassigned</span>
        )}
        {viaNames && (
          <span className="min-w-0 truncate text-[10px] text-foreground/60" title={`Handed down via ${viaNames}`}>
            via {viaNames}
          </span>
        )}
        <span className="note-due ml-auto text-xs">
          {task.status === "done" ? "Done" : <DeadlinePill deadline={task.deadline} />}
        </span>
      </div>

      {editable && onMove && (
        <span className="note-nudge absolute bottom-3 right-3 bg-inherit flex gap-0.5">
          {prev && (
            <button
              type="button"
              onClick={() => onMove(task.id, prev)}
              aria-label="Move left"
              className="inline-flex h-[21px] w-[21px] items-center justify-center rounded-md bg-foreground/10 transition hover:brightness-90"
            >
              <ChevronLeftIcon className="h-3.5 w-3.5" />
            </button>
          )}
          {next && (
            <button
              type="button"
              onClick={() => onMove(task.id, next)}
              aria-label="Move right"
              className="inline-flex h-[21px] w-[21px] items-center justify-center rounded-md bg-foreground/10 transition hover:brightness-90"
            >
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </span>
      )}
    </div>
  );
});
