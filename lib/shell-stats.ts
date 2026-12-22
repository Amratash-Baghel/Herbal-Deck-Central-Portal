import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The numbers and messages the shell shows on every page: open tasks beside
 * "Tasks", who is in today, and the last chats. Runs on the server for the first
 * paint and in the browser to refresh, always as the signed-in person, so RLS
 * decides what comes back. A read that fails is `null` ("unknown"), never 0.
 */
export type ShellScope = {
  me: string;
  /** Owners count every open task; everyone else counts their own. */
  allTasks: boolean;
  /** Whose attendance they may see: the company, their departments, or nobody's. */
  attendance: "all" | string[] | null;
};
export type ShellChat = { id: string; name: string; avatar: string | null; text: string; mine: boolean };
export type ShellStats = {
  openTasks: number | null;
  inToday: number | null;
  staff: number | null;
  chats: ShellChat[] | null;
};

type ChatRow = {
  id: string;
  type: "dm" | "group";
  name: string | null;
  last_message_preview: string | null;
  conversation_participants: { profiles: { full_name: string | null; avatar_path: string | null } | null }[];
  messages: { sender_id: string }[];
};

export async function loadShellStats(db: SupabaseClient, scope: ShellScope, today: string): Promise<ShellStats> {
  const { me, allTasks, attendance } = scope;

  let open = db.from("tasks").select("id", { head: true, count: "exact" }).eq("archived", false).neq("status", "done");
  if (!allTasks) open = open.eq("assigned_to", me);

  // Owners don't clock in, so they are in neither number (same rule as the dashboard).
  const people = Array.isArray(attendance)
    ? db.from("profiles").select("id, profile_departments!inner(department_id)", { head: true, count: "exact" })
        .in("profile_departments.department_id", attendance)
    : db.from("profiles").select("id", { head: true, count: "exact" });
  const none = Promise.resolve({ count: null, error: null });

  const [tasks, staff, logs, chats] = await Promise.all([
    open,
    attendance ? people.is("deactivated_at", null).neq("role", "admin") : none,
    attendance
      ? db.from("activity_logs").select("employee_id, profiles!inner(id)", { head: true, count: "exact" })
          .eq("date", today).is("profiles.deactivated_at", null).neq("profiles.role", "admin")
      : none,
    db.from("conversations")
      .select("id, type, name, last_message_preview, conversation_participants(profiles(full_name, avatar_path)), messages(sender_id)")
      .not("last_message_at", "is", null)
      .order("last_message_at", { ascending: false })
      .limit(3)
      .neq("conversation_participants.profile_id", me)
      .limit(1, { referencedTable: "conversation_participants" })
      .order("created_at", { ascending: false, referencedTable: "messages" })
      .limit(1, { referencedTable: "messages" }),
  ]);

  const count = (r: { count: number | null; error: unknown }) => (r.error ? null : r.count);
  return {
    openTasks: count(tasks),
    inToday: count(logs),
    staff: count(staff),
    chats: chats.error
      ? null
      : (chats.data as unknown as ChatRow[]).map((c) => {
          const other = c.type === "dm" ? c.conversation_participants[0]?.profiles : null;
          return {
            id: c.id,
            name: (c.type === "group" ? c.name : other?.full_name) || (c.type === "group" ? "Group" : "Chat"),
            avatar: other?.avatar_path ?? null,
            text: c.last_message_preview || "Attachment",
            mine: c.messages[0]?.sender_id === me,
          };
        }),
  };
}
