import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { LiveChat } from "@/components/chat/live-chat";
import { time } from "@/lib/perf";
import { summarize } from "@/components/chat/chat-model";
import type { DirectoryEntry } from "@/components/chat/types";

/**
 * Chat — team messaging built on Supabase Realtime. This Server Component loads
 * the initial state (the team directory, the user's conversations, and unread
 * counts); the client takes over for live messaging. File sharing is handled by
 * pasting links (e.g. Google Drive) into messages — no uploads in this phase.
 */
export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string }>;
}) {
  const profile = await requireProfile();
  const { c } = await searchParams;
  const supabase = await createClient();
  const meId = profile.id;

  // One round of reads. RLS returns only this person's conversations and their
  // members, so nothing here has to wait for a list of ids.
  const [{ data: people }, { data: convRows }, { data: members }, { data: unread }] = await time(
    "chat:directory+conversations+members+unread",
    () =>
      Promise.all([
        supabase
          .from("profiles")
          .select("id, full_name, email, deactivated_at, color, avatar_path, post")
          .order("full_name", { nullsFirst: false }),
        supabase.from("conversations").select("id, type, name, last_message_at, last_message_preview"),
        supabase.from("conversation_participants").select("conversation_id, profile_id, is_admin"),
        supabase.rpc("unread_counts"),
      ]),
  );
  const directory: DirectoryEntry[] = (people ?? []).map((p) => ({
    id: p.id,
    name: p.full_name || p.email,
    active: !p.deactivated_at,
    color: p.color,
    avatarPath: p.avatar_path,
    post: p.post,
  }));
  const conversations = summarize(convRows ?? [], members ?? [], unread ?? [], meId);

  return (
    <>
      <LiveChat
        key={meId}
        me={{ id: meId, name: profile.full_name || profile.email }}
        directory={directory}
        conversations={conversations}
        initialConversationId={c}
      />
    </>
  );
}
