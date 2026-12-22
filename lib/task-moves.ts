type Row = { id: string; updated_at: string };

/** The newer of two copies of a row. */
export function newer<T extends Row>(a: T, b: T): T {
  return Date.parse(b.updated_at) >= Date.parse(a.updated_at) ? b : a;
}

/**
 * Keeps an optimistic change on screen until its own answer arrives. Each task
 * remembers what the server last confirmed; an answer to anything but the latest
 * change only updates that, so it can't move the card back, and a failure
 * returns the card to what was really saved rather than to an earlier guess.
 */
export function pendingChanges<T extends Row>() {
  const open = new Map<string, { latest: number; saved: T }>();
  let counter = 0;
  return {
    /** Call before the optimistic update, with the task as it is on screen. */
    begin(task: T): number {
      const id = ++counter, entry = open.get(task.id);
      if (entry) entry.latest = id;
      else open.set(task.id, { latest: id, saved: task });
      return id;
    },
    /** The row to show now, or null while a newer change is still on its way. */
    settle(taskId: string, change: number, row?: T | null): T | null {
      const entry = open.get(taskId);
      if (!entry) return null;
      if (row) entry.saved = newer(entry.saved, row);
      if (entry.latest !== change) return null;
      open.delete(taskId);
      return entry.saved;
    },
    /** A live update. False while a change is pending: it is kept for `settle`. */
    receive(row: Partial<T> & Row): boolean {
      const entry = open.get(row.id);
      if (!entry) return true;
      entry.saved = newer(entry.saved, { ...entry.saved, ...row });
      return false;
    },
  };
}
