import type { Notification } from "./types";

/** Read the conversation id a notification points at, if any. */
export function conversationOf(n: Notification): string | null {
  const id = n.data?.["conversationId"];
  return typeof id === "string" ? id : null;
}

/**
 * Lays server rows under the ones already on screen: one entry per id, newest
 * first. A row read on either side stays read.
 */
export function mergeNotifications(live: Notification[], rows: Notification[]): Notification[] {
  const byId = new Map(rows.map((n) => [n.id, n]));
  for (const n of live) byId.set(n.id, { ...n, read_at: n.read_at ?? byId.get(n.id)?.read_at ?? null });
  return [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
