import type { ConversationSummary } from "./types";
// Typed into the message body, so unlike reactions this is not capped by the database check constraint.
export const PICKER_EMOJI = ["😀","😃","😄","😁","😅","😂","🙂","😉","😊","😇","🥰","😍","😘","😋","😎","🤩","🤔","🤗","🙃","😴","😐","😢","😭","😤","😱","🤯","🥳","😬","🙄","😷","👍","👎","👌","🙏","👏","🙌","💪","🤝","👋","✌️","❤️","🧡","💚","💙","💜","🔥","✨","⭐","🎉","🎊","💯","✅","❌","⚠️","📌","📎","📅","⏰","☕","🌿","🌱","🍀","🚀","💡"];
export type GroupableMessage = { id: string; sender_id: string; conversation_id: string; created_at: string };
// Built once: constructing an Intl formatter costs ~50x more than using one, and
// the conversation list formats a date per row on every render. (Self-contained
// rather than imported from lib/time so node's test runner can load this file.)
const CONVERSATION_DATE = new Intl.DateTimeFormat("en-IN", {month:"short",day:"numeric",timeZone:"Asia/Kolkata"});
export function formatConversationDate(date:string):string {
  return CONVERSATION_DATE.format(new Date(date));
}
export function messageTextParts(body:string, mentions:string[]):{text:string;kind:"text"|"link"|"mention"}[] {
  const names=mentions.filter(Boolean).sort((a,b)=>b.length-a.length);
  const parts:{text:string;kind:"text"|"link"|"mention"}[]=[];
  let cursor=0,plain="";
  while(cursor<body.length) {
    const rest=body.slice(cursor);
    const url=rest.match(/^https?:\/\/[^\s]+/)?.[0];
    const mention=names.find(name=>rest.startsWith("@"+name));
    const token=url || (mention ? "@"+mention : "");
    if(token) {
      if(plain) {parts.push({text:plain,kind:"text"});plain="";}
      parts.push({text:token,kind:url ? "link":"mention"});cursor+=token.length;
    } else {plain+=body[cursor];cursor++;}
  }
  if(plain) parts.push({text:plain,kind:"text"});
  return parts;
}
export function canGroup(a: GroupableMessage | undefined, b: GroupableMessage): boolean {
  if (!a || a.sender_id !== b.sender_id || a.conversation_id !== b.conversation_id) return false;
  const first = new Date(a.created_at); const second = new Date(b.created_at);
  const gap = second.getTime() - first.getTime();
  return first.toDateString() === second.toDateString() && gap >= 0 && gap <= 300_000;
}
export function isNearBottom(top: number, height: number, total: number) { return total - top - height <= 96; }
/** A link that points straight at a .gif file, so it can render inline. */
export function isGifUrl(url: string): boolean { return /^https:\/\/[^\s]+\.gif(\?[^\s]*)?$/i.test(url); }
/** A message preview for lists and notifications: a GIF sent as a link reads as "GIF", not a CDN URL. */
export function previewText(text: string): string { return isGifUrl(text.trim()) ? "GIF" : text; }
/** Splice text into a caret position or over a selection, clamped to the text. */
export function insertAt(text: string, start: number, end: number, insert: string): string {
  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));
  return text.slice(0, from) + insert + text.slice(to);
}
/**
 * One refresh at a time per key. Callers during a run share a single follow-up
 * (so a change that landed after the run read its rows is still picked up); a
 * new key starts at once and drops the old key's follow-up. `run` handles its
 * own errors.
 */
export function coalescer() {
  type Slot = { key: string; current: Promise<void>; queued?: Promise<void> };
  let slot: Slot | null = null;
  function start(key: string, run: () => Promise<void>): Promise<void> {
    const own: Slot = { key, current: Promise.resolve() };
    slot = own;
    own.current = run().finally(() => { if (slot === own && !own.queued) slot = null; });
    return own.current;
  }
  return (key: string, run: () => Promise<void>): Promise<void> => {
    const busy = slot;
    if (busy?.key !== key) return start(key, run);
    return busy.queued ??= busy.current.then(() => slot === busy ? start(key, run) : undefined);
  };
}
type ConversationRow = { id: string; type: ConversationSummary["type"]; name: string | null; last_message_at: string | null; last_message_preview: string | null };
type MemberRow = { conversation_id: string; profile_id: string; is_admin: boolean };
/** The conversation list, newest first, from the caller's own (RLS-scoped) rows. */
export function summarize(conversations: ConversationRow[], members: MemberRow[], unread: { conversation_id: string; unread: number }[], meId: string): ConversationSummary[] {
  const byConversation = new Map<string, MemberRow[]>();
  for (const m of members) { const list = byConversation.get(m.conversation_id); if (list) list.push(m); else byConversation.set(m.conversation_id, [m]); }
  const counts = new Map(unread.map(u => [u.conversation_id, Number(u.unread)]));
  return conversations.filter(c => byConversation.get(c.id)?.some(m => m.profile_id === meId)).map(c => {
    const people = byConversation.get(c.id)!;
    return { id: c.id, type: c.type, name: c.name, participantIds: people.map(m => m.profile_id),
      amAdmin: people.some(m => m.profile_id === meId && m.is_admin), unread: counts.get(c.id) || 0,
      lastMessageAt: c.last_message_at, lastMessagePreview: c.last_message_preview };
  }).sort((a, b) => (b.lastMessageAt || "").localeCompare(a.lastMessageAt || "") || a.id.localeCompare(b.id));
}
/** When a message row last changed, for telling which of two copies is newer. */
export function version(m: { created_at: string; edited_at?: string | null; deleted_at?: string | null }): number {
  return Math.max(Date.parse(m.created_at), Date.parse(m.edited_at || "") || 0, Date.parse(m.deleted_at || "") || 0);
}
export function mergeMessages<T extends GroupableMessage>(existing: T[], incoming: T[]): T[] {
  return [...new Map([...existing, ...incoming].map(m => [m.id, m])).values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}
