"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useSearchParams } from "next/navigation";
import { TaskCard } from "@/components/tasks/task-card";
import { createClient } from "@/lib/supabase/client";
import { TaskDetailDialog } from "@/components/tasks/task-detail-dialog";
import {
  createTask,
  moveTask,
  updateTask,
  archiveTask,
  deleteTask,
  restoreTask,
  bulkMoveTasks,
  bulkArchiveTasks,
  type UpdateTaskInput,
} from "@/app/(dashboard)/tasks/actions";
import { STATUS_COLUMNS, statusLabel, isAgedDone } from "@/lib/tasks";
import {
  PlusIcon,
  SearchIcon,
  TrashIcon,
  ChevronDownIcon,
} from "@/components/icons";
import { TASK_FILTERS, inTaskFilter, taskFilter } from "@/lib/task-filter";
import { markOutdated } from "@/lib/navigation-intent";
import { newer, pendingChanges } from "@/lib/task-moves";
import { perfEnd, perfStart } from "@/lib/client-perf";
import type { Task, TaskStatus } from "@/lib/types";
import type { Person, DeptRef } from "@/components/tasks/types";

/**
 * Whether the History panel is open — a per-browser preference, read the same
 * way the theme is (an external store via useSyncExternalStore) so the server
 * and the first client render agree. localStorage is the store; `fallback`
 * stands in when storage throws (private window, blocked site data) so the
 * panel still toggles for the visit, it just isn't remembered.
 */
const HISTORY_OPEN_KEY = "hd.tasks.history-open";
const HISTORY_OPEN_EVENT = "taskhistorytoggle";

let historyOpenFallback = false;

function subscribeHistoryOpen(callback: () => void) {
  window.addEventListener(HISTORY_OPEN_EVENT, callback);
  return () => window.removeEventListener(HISTORY_OPEN_EVENT, callback);
}

function getHistoryOpen(): boolean {
  try {
    const stored = localStorage.getItem(HISTORY_OPEN_KEY);
    if (stored !== null) return stored === "1";
  } catch {
    // Storage blocked — fall through to the in-memory value.
  }
  return historyOpenFallback;
}

/** Closed on the server, so the board ships at full width before hydration. */
function getHistoryOpenOnServer(): boolean {
  return false;
}

function setHistoryOpen(open: boolean) {
  historyOpenFallback = open;
  try {
    localStorage.setItem(HISTORY_OPEN_KEY, open ? "1" : "0");
  } catch {
    // Storage blocked — the panel still opens, it just won't be remembered.
  }
  window.dispatchEvent(new Event(HISTORY_OPEN_EVENT));
}

/** Drops ?show= without a server round trip; useSearchParams follows along. */
function clearTaskFilter() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("show")) return;
  url.searchParams.delete("show");
  window.history.replaceState(null, "", url);
}

function subscribeHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

/**
 * The blank "Write a note…" sticky at the top of To Do. It owns the draft title,
 * so typing re-renders this one note rather than the whole board — on a board
 * of a few hundred notes that was ~3,000 components per keystroke.
 */
function QuickAddNote({
  noDept,
  onError,
  onCreated,
}: {
  noDept: boolean;
  onError: (message: string | null) => void;
  onCreated: (task: Task) => void;
}) {
  const [quickTitle, setQuickTitle] = useState("");
  const [adding, setAdding] = useState(false);

  async function handleQuickAdd() {
    const title = quickTitle.trim();
    if (!title || adding || noDept) return;
    setAdding(true);
    onError(null);
    try {
      const res = await createTask({ title });
      if (res.ok && res.task) {
        onCreated(res.task as Task);
        setQuickTitle("");
      } else onError(res.error || "Could not create task.");
    } catch {
      onError("Could not confirm the save. Check the board before retrying.");
    } finally {
      setAdding(false);
    }
  }

  return (
    <input
      aria-label="Write a note and press Enter to create a task"
      value={quickTitle}
      onChange={(e) => setQuickTitle(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          void handleQuickAdd();
        }
      }}
      disabled={noDept || adding}
      placeholder="Write a note…"
      className="ml-auto min-w-0 w-1/2 rounded-lg bg-transparent px-1 text-right text-xs placeholder:text-muted-foreground focus:bg-card focus:text-left"
    />
  );
}

/**
 * "My Board" — a personal kanban of the tasks you created or were assigned.
 * Quick-add a sticky note (type a title, hit enter), drag between columns or use
 * the ◀ ▶ controls, and open a card for the full editor. State is optimistic;
 * the server actions persist and the activity log/EOD update behind the scenes.
 */
export function TaskBoard({
  me,
  canManage,
  canAssignOthers,
  initialTasks,
  initialHistory,
  todayISO,
  people,
  assignable,
  departments,
  allDepartments,
}: {
  me: Person;
  canManage: boolean;
  /** Can assign tasks to other people (admins/HR anyone; team leads their dept). */
  canAssignOthers: boolean;
  initialTasks: Task[];
  /** Completed tasks the nightly cron archived off the board after a week. */
  initialHistory: Task[];
  /** Today in the business timezone, for deciding which notes read as aged. */
  todayISO: string;
  people: Person[];
  assignable: Person[];
  departments: DeptRef[];
  allDepartments: DeptRef[];
}) {
  const [tasks, setTasks] = useState<Task[]>(initialTasks);
  const [history, setHistory] = useState<Task[]>(initialHistory);
  const [changes] = useState(() => pendingChanges<Task>());

  // Live moves for tasks someone else is working on (ones you assigned or
  // handed down): when the assignee drags it to In Progress or Done, your copy
  // moves too, without a refresh. Only those task ids are subscribed to, so
  // other people's edits cost nothing.
  const watchKey = useMemo(
    () =>
      tasks
        .filter((t) => t.assigned_to && t.assigned_to !== me.id)
        .map((t) => t.id)
        .sort()
        .slice(0, 100)
        .join(","),
    [tasks, me.id],
  );
  useEffect(() => {
    if (!watchKey) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`board-watch-${me.id}-${watchKey.length}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "tasks", filter: `id=in.(${watchKey})` },
        (payload) => {
          markOutdated();
          const next = payload.new as Partial<Task> & { id: string };
          if (!changes.receive(next as Partial<Task> & { id: string; updated_at: string })) return;
          setTasks((prev) => prev.map((t) => (t.id === next.id ? newer(t, { ...t, ...next }) : t)));
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [watchKey, me.id, changes]);
  const [openId, setOpenId] = useState<string | null>(null);
  /** The full create dialog, opened from the + button beside the quick-add box. */
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("");
  const boardDepartments = useMemo(() => {
    const ids = new Set(tasks.map(t => t.department_id));
    return allDepartments.filter(d => ids.has(d.id) || d.id === department);
  }, [tasks, allDepartments, department]);
  const [dragOver, setDragOver] = useState<TaskStatus | null>(null);
  /** Null until someone toggles it: closed, unless a link points into the pile. */
  const [pileToggled, setPileOpen] = useState<boolean | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  /** History is collapsed by default, so the board keeps its full width. */
  const historyOpen = useSyncExternalStore(
    subscribeHistoryOpen,
    getHistoryOpen,
    getHistoryOpenOnServer,
  );
  const showHistoryNotes = historyOpen;
  const filter = taskFilter(useSearchParams().get("show"));
  const columnsRef = useRef<HTMLDivElement>(null);
  // The card a /tasks#task-<id> link points at. Read here because CSS :target
  // doesn't follow the router's own navigation. The last one counts: after a
  // reload on #task-x, Next.js 16.2 turns a link to #task-y into #task-x#task-y.
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "");
  const linkedId = hash.includes("#task-") ? hash.split("#task-").pop() : null;
  useEffect(() => {
    const card = linkedId && document.getElementById(`task-${linkedId}`);
    if (!card) return;
    // A pile that just opened is still spreading; its cards settle first.
    const spreading = card.closest(".pile")?.getAnimations({ subtree: true }) ?? [];
    void Promise.allSettled(spreading.map((a) => a.finished)).then(() => {
      card.scrollIntoView({ block: "center" });
      card.querySelector("button")?.focus({ preventScroll: true });
    });
  }, [linkedId]);

  const nameOf = useMemo(() => {
    const m = new Map(people.map((p) => [p.id, p.name]));
    return (id: string | null) => (id ? m.get(id) ?? "Someone" : null);
  }, [people]);

  const deptOf = useMemo(() => {
    const m = new Map(allDepartments.map((d) => [d.id, d]));
    return (id: string) => m.get(id);
  }, [allDepartments]);

  const noteColorOf = useMemo(() => {
    const m = new Map(people.map((p) => [p.id, p.noteColor ?? null]));
    return (id: string | null) => (id ? m.get(id) ?? null : null);
  }, [people]);

  const noDept = departments.length === 0;

  // The committed task list, for the optimistic handlers below to roll back
  // to. Read through a ref so those handlers can keep one identity for the
  // life of the board — which is what lets every memoised card skip renders.
  const tasksRef = useRef(tasks);
  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  const replaceTask = useCallback((updated: Task) => {
    setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
  }, []);

  const handleCreated = useCallback((task: Task) => {
    setQuery("");
    setDepartment("");
    clearTaskFilter();
    setTasks((prev) => [task, ...prev]);
  }, []);

  const openCreate = useCallback(() => setCreating(true), []);

  /** Create with the full form (assignee, deadline, colour, description) in one pass. */
  async function handleCreate(patch: UpdateTaskInput) {
    const res = await createTask({
      title: patch.title ?? "",
      description: patch.description ?? undefined,
      departmentId: patch.departmentId,
      assignedTo: patch.assignedTo,
      deadline: patch.deadline,
      color: patch.color,
    });
    if (res.ok && res.task) {
      handleCreated(res.task as Task);
    }
    return res;
  }

  // Preserve the pointer's grip so a corner pickup doesn't jump to the centre on drop.
  const grip = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const landing = useRef<{ id: string; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const from = landing.current;
    if (!from) return;
    landing.current = null;
    const card = document.querySelector<HTMLElement>(`[data-task-card="${CSS.escape(from.id)}"]`);
    if (!card || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rect = card.getBoundingClientRect();
    const zoom = rect.width / card.offsetWidth || 1;
    const x = (from.x - rect.left - rect.width / 2) / zoom;
    const y = (from.y - rect.top - rect.height / 2) / zoom;
    card.animate([
      { transform: `translate(${x}px, ${y}px) scale(1.025)`, zIndex: 10 },
      { transform: "translate(0, 0) scale(1)", zIndex: 10 },
    ], { duration: 260, easing: "cubic-bezier(.2,.8,.25,1)" });
  }, [tasks]);

  const handleMove = useCallback(
    async (taskId: string, status: TaskStatus, drop?: { x: number; y: number }) => {
      setActionError(null);
      const before = tasksRef.current.find(t => t.id === taskId);
      if (!before || before.status === status) return;
      const rect = document.querySelector(`[data-task-card="${CSS.escape(taskId)}"]`)?.getBoundingClientRect();
      if (rect) landing.current = { id: taskId, ...(drop ?? {
        x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      }) };
      const change = changes.begin(before);
      perfStart("task:drop");
      setTasks(prev => prev.map(t => t.id === taskId ? { ...t, status } : t));
      const res = await moveTask(taskId, status).catch(() => null);
      if (res?.ok) perfEnd("task:saved", "task:drop");
      else setActionError(res?.error ?? "Could not move this task. Check your connection and try again.");
      const row = changes.settle(taskId, change, res?.ok ? res.task : null);
      if (row) replaceTask(row);
    },
    [replaceTask, changes],
  );
  const moveCard = useCallback(
    (taskId: string, status: TaskStatus) => void handleMove(taskId, status),
    [handleMove],
  );

  async function handleSave(taskId: string, patch: UpdateTaskInput) {
    const res = await updateTask(taskId, patch);
    if (res.ok && res.task) replaceTask(res.task);
    return res;
  }

  const handleAssign = useCallback(
    async (taskId: string, assigneeId: string | null) => {
      const before = tasksRef.current.find((t) => t.id === taskId);
      if (!before) return;
      setActionError(null);
      const change = changes.begin(before);
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, assigned_to: assigneeId } : t)),
      );
      const res = await updateTask(taskId, { assignedTo: assigneeId }).catch(() => null);
      if (!res?.ok) setActionError(res?.error ?? "Could not reassign this task.");
      const row = changes.settle(taskId, change, res?.ok ? res.task : null);
      if (row) replaceTask(row);
    },
    [replaceTask, changes],
  );
  const assignCard = useCallback(
    (taskId: string, assigneeId: string | null) => void handleAssign(taskId, assigneeId),
    [handleAssign],
  );

  async function handleArchive(taskId: string) {
    await removeCard(taskId, archiveTask, "Could not archive this task.");
  }

  /** Takes a card off the board at once and puts it back if the server refuses. */
  async function removeCard(taskId: string, act: typeof archiveTask, message: string) {
    const task = tasks.find((t) => t.id === taskId);
    setActionError(null);
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
    setOpenId(null);
    const res = await act(taskId).catch(() => null);
    if (res?.ok) return;
    if (task) setTasks((prev) => (prev.some((t) => t.id === taskId) ? prev : [task, ...prev]));
    setActionError(res?.error ?? message);
  }

  async function handleRestore(taskId: string, status: TaskStatus) {
    const task = history.find((t) => t.id === taskId);
    if (!task) return;
    setActionError(null);
    setHistory((prev) => prev.filter((t) => t.id !== taskId));
    const res = await restoreTask(taskId, status);
    if (res.ok && res.task) {
      setTasks((prev) => [res.task as Task, ...prev]);
    } else {
      setHistory((prev) => [task, ...prev]);
      setActionError(res.error ?? "Could not restore the task.");
    }
  }

  async function handleDelete(taskId: string) {
    await removeCard(taskId, deleteTask, "Could not delete this task.");
  }

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  function exitSelect() {
    setSelectMode(false);
    setSelected(new Set());
  }

  async function handleBulkMove(status: TaskStatus) {
    const ids = [...selected];
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setActionError(null);
    const res = await bulkMoveTasks(ids, status).catch((): Awaited<ReturnType<typeof bulkMoveTasks>> => ({ ok: false }));
    setBulkBusy(false);
    if (res.ok && res.tasks) {
      const map = new Map(res.tasks.map((t) => [t.id, t]));
      setTasks((prev) => prev.map((t) => { const row = map.get(t.id); return row ? newer(t, row) : t; }));
      if (res.skipped) setActionError(`${res.skipped} task(s) couldn't be moved.`);
      exitSelect();
    } else {
      setActionError(res.error ?? "Could not move the tasks.");
    }
  }

  async function handleBulkArchive() {
    const ids = [...selected];
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setActionError(null);
    const res = await bulkArchiveTasks(ids);
    setBulkBusy(false);
    if (res.ok) {
      setTasks((prev) => prev.filter((t) => !selected.has(t.id)));
      if (res.skipped) setActionError(`${res.skipped} task(s) couldn't be archived.`);
      exitSelect();
    } else {
      setActionError(res.error ?? "Could not archive the tasks.");
    }
  }

  const openTask =
    tasks.find((t) => t.id === openId) ??
    history.find((t) => t.id === openId) ??
    null;
  const openIsHistory = openTask !== null && !tasks.includes(openTask);

  // Each column's notes, newest first, with Done split into today's (fresh)
  // and the older pile. Only recomputed when the tasks themselves change.
  const search = query.trim().toLowerCase();
  const listed = useMemo(
    () => (filter ? tasks.filter((t) => inTaskFilter(t, filter, me.id, todayISO)) : tasks),
    [tasks, filter, me.id, todayISO],
  );
  const visibleTasks = useMemo(() => listed.filter(t =>
    (!department || t.department_id === department) &&
    (!search || t.title.toLowerCase().includes(search) || nameOf(t.assigned_to)?.toLowerCase().includes(search))
  ), [listed, department, search, nameOf]);
  const columns = useMemo(
    () =>
      STATUS_COLUMNS.map((col) => {
        const items = visibleTasks
          .filter((t) => t.status === col.value)
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        // Done splits in two: today's wins stay full size, everything older
        // collapses into the pile below them.
        const piled =
          col.value === "done"
            ? items.filter((t) => isAgedDone(t, todayISO))
            : [];
        const fresh = piled.length
          ? items.filter((t) => !isAgedDone(t, todayISO))
          : items;
        return { col, items, piled, fresh };
      }),
    [visibleTasks, todayISO],
  );

  /** One board note. Shared by the live columns and the collapsed Done pile. */
  function renderCard(task: Task) {
    const dept = deptOf(task.department_id);
    // The assignee, a manager, or someone who can assign others (team lead over
    // their dept) may move a task.
    // A lead who only passed this task on sees it move live but doesn't drag it:
    // the person doing the work moves it.
    const handedOn =
      task.assigned_to !== me.id && task.created_by !== me.id && (task.handled_by ?? []).includes(me.id);
    const canMove =
      !handedOn &&
      (canManage || canAssignOthers || task.assigned_to === me.id || task.assigned_to === null);
    // Reassign: managers + team leads (or an unassigned task) — but never once
    // the task is Done (its assignee is locked).
    const canReassign =
      !handedOn && (canAssignOthers || task.assigned_to === null) && task.status !== "done";
    const via = (task.handled_by ?? []).map((id) => nameOf(id)).filter(Boolean).join(", ");
    return (
      <TaskCard
        key={task.id}
        task={task}
        assigneeName={nameOf(task.assigned_to)}
        viaNames={via || null}
        deptName={dept?.name ?? "—"}
        deptSlug={dept?.slug ?? null}
        todayISO={todayISO}
        editable
        assignable={assignable}
        assigneeNoteColor={noteColorOf(task.assigned_to)}
        selectable={selectMode}
        selected={selected.has(task.id)}
        linked={task.id === linkedId}
        onToggleSelect={toggleSelect}
        onOpen={setOpenId}
        onMove={!selectMode && canMove ? moveCard : undefined}
        onAssign={!selectMode && canReassign ? assignCard : undefined}
      />
    );
  }

  return (
    <>
      {noDept && (
        <p className="mb-4 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
          You&apos;re not in a department yet — ask an admin to add you before
          creating tasks.
        </p>
      )}

      {actionError && (
        <p
          role="alert"
          className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"
        >
          {actionError}
        </p>
      )}

      {/* Multi-select toolbar */}
      <div className="board-actions mb-4 flex flex-wrap items-center justify-end gap-2 text-sm">
        {!selectMode ? (
          <>
            <button type="button" onClick={() => setSelectMode(true)} className="rounded-full bg-card px-5 py-3 hover:bg-accent">Select</button>
            <button type="button" onClick={openCreate} disabled={noDept} className="inline-flex items-center gap-1 rounded-full bg-foreground px-5 py-3 font-semibold text-background hover:opacity-85 disabled:opacity-50">
              <PlusIcon className="size-4" /> New task
            </button>
          </>
        ) : (
          <>
            <span className="text-sm font-medium">{selected.size} selected</span>
            {STATUS_COLUMNS.map((col) => (
              <button
                key={col.value}
                type="button"
                disabled={selected.size === 0 || bulkBusy}
                onClick={() => void handleBulkMove(col.value)}
                className="rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-accent disabled:opacity-40"
              >
                Move to {statusLabel(col.value)}
              </button>
            ))}
            <button
              type="button"
              disabled={selected.size === 0 || bulkBusy}
              onClick={() => void handleBulkArchive()}
              className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-accent disabled:opacity-40"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              Archive
            </button>
            <button
              type="button"
              onClick={exitSelect}
              className="ml-auto rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm transition hover:opacity-90"
            >
              Done
            </button>
          </>
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="flex w-full items-center gap-2 rounded-full bg-card px-4 py-3 text-sm focus-within:ring-2 sm:w-80">
          <SearchIcon className="size-4" />
          <input type="search" aria-label="Search tasks" placeholder="Search tasks" value={query}
            onChange={e => setQuery(e.target.value)} disabled={selectMode} className="min-w-0 flex-1 bg-transparent outline-none" />
        </label>
        {[{ id: "", name: "All departments" }, ...boardDepartments].map(d => (
          <button key={d.id} type="button" disabled={selectMode} aria-pressed={department === d.id}
            onClick={() => setDepartment(d.id)}
            className="rounded-full bg-card px-3 py-2 text-xs transition-colors hover:bg-accent aria-pressed:bg-[#c72129] aria-pressed:font-semibold aria-pressed:text-white">
            {d.name}
          </button>
        ))}
      </div>
      {filter && (
        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
          <span className="inline-flex items-center gap-3 rounded-full bg-card py-1.5 pl-4 pr-1.5">
            <span role="status" className="font-medium">
              {TASK_FILTERS[filter].label}, {listed.length} {listed.length === 1 ? "task" : "tasks"}
            </span>
            <button type="button" disabled={selectMode}
              onClick={() => {
                clearTaskFilter();
                columnsRef.current?.focus({ preventScroll: true }); // this button is about to go
              }}
              className="rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background hover:opacity-85 disabled:opacity-50">
              Show all
            </button>
          </span>
          {listed.length === 0 && <span className="text-muted-foreground">{TASK_FILTERS[filter].empty}</span>}
        </div>
      )}
      <div
        ref={columnsRef}
        tabIndex={-1}
        className="grid grid-cols-1 items-start gap-3 outline-none lg:grid-cols-3"
        onDragStartCapture={e => {
          const card = (e.target as HTMLElement).closest<HTMLElement>("[data-task-card]");
          if (!card?.draggable || !card.dataset.taskCard) return;
          const rect = card.getBoundingClientRect();
          grip.current = {
            id: card.dataset.taskCard,
            dx: rect.left + rect.width / 2 - e.clientX,
            dy: rect.top + rect.height / 2 - e.clientY,
          };
        }}
        onDragEnd={() => {
          grip.current = null;
          setDragOver(null);
        }}
      >
        {columns.map(({ col, items, piled, fresh }) => {
          const pileOpen = pileToggled ?? piled.some((t) => t.id === linkedId);
          return (
            <div
              key={col.value}
              data-m="card"
              onDragOver={(e) => {
                if (!grip.current) return;
                e.preventDefault();
                setDragOver(col.value);
              }}
              onDragLeave={(e) => {
                if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
                setDragOver(c => c === col.value ? null : c);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(null);
                const held = grip.current;
                grip.current = null;
                if (!held || held.id !== e.dataTransfer.getData("application/x-studio-task")) return;
                void handleMove(held.id, col.value, { x: e.clientX + held.dx, y: e.clientY + held.dy });
              }}
              className={`col-well flex flex-col rounded-3xl border bg-muted p-3 transition ${
                dragOver === col.value ? "ring-2 ring-primary" : ""
              }`}
            >
              <div className="mb-3 flex items-center gap-2 px-1">
                <h2 className="text-sm font-semibold tracking-tight">{col.label}</h2>
                <span className="rounded-full bg-foreground px-2 text-xs font-medium text-background">{items.length}</span>
                {col.value === "todo" && (
                  <QuickAddNote noDept={noDept} onError={setActionError} onCreated={handleCreated} />
                )}
                {col.value === "done" && (
                  <button className="ml-auto text-xs text-muted-foreground hover:underline"
                    aria-expanded={historyOpen} aria-controls="task-history-panel"
                    onClick={() => {
                      setHistoryOpen(!historyOpen);
                      if (!historyOpen) requestAnimationFrame(() => document.getElementById("task-history-panel")?.scrollIntoView({block:"start"}));
                    }}>History {history.length}</button>
                )}
              </div>
              <div className="flex flex-col gap-2">
                {fresh.map(renderCard)}
                {items.length === 0 && col.value !== "todo" && (
                  <p className="px-1 py-6 text-center text-xs text-muted-foreground">
                    {filter ? "Nothing in this list." : "Nothing here yet."}
                  </p>
                )}
              </div>

              {/* Older Done work is a pile, not a list: notes overlap to a
                  title strip each, so sixteen finished tasks cost an inch of
                  column instead of a scrollbar. Collapsed, a click anywhere on
                  it fans it open rather than opening the note it landed on —
                  hence capture, before the note's own handler sees it. */}
              {piled.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setPileOpen(!pileOpen)}
                    aria-expanded={pileOpen}
                    aria-controls="done-pile"
                    className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-2.5 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
                  >
                    <ChevronDownIcon
                      className={`h-3.5 w-3.5 transition-transform ${
                        pileOpen ? "rotate-180" : ""
                      }`}
                    />
                    {piled.length} earlier
                  </button>
                  <div
                    id="done-pile"
                    className={`pile mt-3 ${pileOpen ? "open" : ""}`}
                    onClickCapture={(e) => {
                      if (pileOpen) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setPileOpen(true);
                    }}
                  >
                    {piled.map(renderCard)}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* History — completed work the nightly job archived off the board after a
          week. Not a status, so it sits outside STATUS_COLUMNS and takes no
          drops; a note comes back only via an explicit restore. It sits under
          the board rather than in it, so collapsed it costs a strip of height
          and no width at all. */}
      <div className={historyOpen ? "mt-4" : "hidden"}>
        <h2>
          <button
            type="button"
            onClick={() => {
              setHistoryOpen(!historyOpen);
            }}
            aria-expanded={historyOpen}
            aria-controls="task-history-panel"
            className={`flex min-h-11 w-full items-center gap-2.5 border border-dashed bg-muted/30 px-4 py-2.5 text-left text-muted-foreground transition hover:bg-accent hover:text-foreground ${
              historyOpen
                ? "rounded-t-2xl border-b-transparent"
                : "rounded-2xl"
            }`}
          >
            <ChevronDownIcon
              className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${
                historyOpen ? "rotate-180" : ""
              }`}
            />
            <span className="text-sm font-semibold tracking-tight">History</span>
            <span className="rounded-full bg-background px-2 py-0.5 text-xs font-medium">
              {history.length}
            </span>
            <span className="ml-auto hidden text-xs sm:inline">
              Finished more than a week ago
            </span>
          </button>
        </h2>

        {/* 0fr → 1fr animates to the content's own height without measuring it.
            `inert` keeps the collapsed cards off the tab order and away from
            screen readers — they're still in the DOM, just not reachable. */}
        <div
          id="task-history-panel"
          className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${
            historyOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
          }`}
        >
          <div className="min-h-0 overflow-hidden" inert={!historyOpen}>
            <div className="grid gap-3 rounded-b-2xl border border-t-0 border-dashed bg-muted/20 p-3 sm:grid-cols-2 lg:grid-cols-4">
              {history.length === 0 && (
                <p className="col-span-full px-1 py-4 text-center text-xs text-muted-foreground">
                  Tasks finished more than a week ago land here.
                </p>
              )}
              {showHistoryNotes && history.map((task) => {
                const dept = deptOf(task.department_id);
                const canRestore =
                  canManage ||
                  canAssignOthers ||
                  task.assigned_to === me.id ||
                  task.assigned_to === null;
                return (
                  <div key={task.id} className="flex flex-col gap-1">
                    <TaskCard
                      task={task}
                      assigneeName={nameOf(task.assigned_to)}
                      deptName={dept?.name ?? "—"}
                      deptSlug={dept?.slug ?? null}
                      todayISO={todayISO}
                      editable={false}
                      assigneeNoteColor={noteColorOf(task.assigned_to)}
                      onOpen={setOpenId}
                    />
                    {canRestore && (
                      <div className="flex items-center gap-1 px-1 text-[10px] text-muted-foreground">
                        <span>Restore to</span>
                        {STATUS_COLUMNS.filter((c) => c.value !== "done").map(
                          (c) => (
                            <button
                              key={c.value}
                              type="button"
                              onClick={() => void handleRestore(task.id, c.value)}
                              className="rounded-md border px-1.5 py-0.5 font-medium transition hover:bg-accent hover:text-foreground"
                            >
                              {c.label}
                            </button>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {openTask && (
        <TaskDetailDialog
          task={openTask}
          editable={!openIsHistory}
          canReassign={
            !openIsHistory &&
            (canAssignOthers || openTask.assigned_to === null) &&
            openTask.status !== "done"
          }
          assignable={assignable}
          departments={departments}
          creatorName={nameOf(openTask.created_by) ?? "Someone"}
          canDelete={openTask.created_by === me.id}
          onClose={() => setOpenId(null)}
          onSave={(patch) => handleSave(openTask.id, patch)}
          onArchive={() => void handleArchive(openTask.id)}
          onDelete={() => void handleDelete(openTask.id)}
        />
      )}

      {creating && (
        <TaskDetailDialog
          editable
          canReassign={canAssignOthers}
          assignable={assignable}
          departments={departments}
          creatorName={me.name}
          canDelete={false}
          meId={me.id}
          onClose={() => setCreating(false)}
          onSave={handleCreate}
        />
      )}
    </>
  );
}
