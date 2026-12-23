"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { coalescer, mergeMessages, summarize, version } from "./chat-model";
import { useNotifications } from "@/components/notifications/notifications-provider";
import { portalIsFocused } from "@/lib/desktop-notifications";
import type { Message } from "@/lib/types";
import type { ConversationSummary, DirectoryEntry } from "./types";

export type Reaction = {message_id:string; profile_id:string; emoji:string};
export type Participant = {profile_id:string; last_read_at:string; joined_at:string; is_admin:boolean};
export type LiveMessage = Message & {reply?:string; edited?:boolean; deleted?:boolean; reactions?:Reaction[]; pinned?:boolean; pinnedBy?:string};
export function useLiveChat(meId:string, initial:ConversationSummary[], initialDirectory:DirectoryEntry[], initialId?:string) {
  const [supabase] = useState(() => createClient());
  const router = useRouter();
  const {markConversationRead,setActiveConversation} = useNotifications();
  const [conversations,setConversations] = useState(initial);
  const [directory,setDirectory] = useState(initialDirectory);
  const [selected,setSelected] = useState(initialId || "");
  const [base,setBase] = useState<LiveMessage[]>([]);
  const [participants,setParticipants] = useState<Participant[]>([]);
  const [loading,setLoading] = useState(Boolean(initialId));
  const [loadError,setLoadError] = useState("");
  const [advanced,setAdvanced] = useState(false);
  const [connection,setConnection] = useState("Connecting");
  const [hasOlder,setHasOlder] = useState(false);
  const [olderBusy,setOlderBusy] = useState(false);
  const [unreadAfter,setUnreadAfter] = useState<string | null>(null);
  const [pinnedMessages,setPinnedMessages] = useState<LiveMessage[]>([]);
  const pinnedRef = useRef(pinnedMessages);
  useEffect(() => { pinnedRef.current = pinnedMessages; },[pinnedMessages]);
  const [windowed,setWindowed] = useState(false);
  const windowedRef = useRef(false);
  const selectedRef = useRef(selected);
  const messagesRef = useRef(base);
  const generation = useRef(0);
  const capability = useRef(false);
  /** Settles once the server has said whether replies, reactions and pins exist. */
  const capabilityReady = useRef<Promise<boolean>>(new Promise(() => {}));
  const syncSequence = useRef(0);
  const [oncePerThread] = useState(coalescer);
  const [oncePerList] = useState(coalescer);
  /** Cancels the reads of a thread that is no longer on screen. */
  const reads = useRef<AbortController | null>(null);
  /** Set while a refresh should also re-read the older loaded pages (after a reconnect). */
  const deep = useRef(false);
  /** Bumped by every live reaction or pin, so a slower read can't undo it. */
  const extrasSequence = useRef(0);
  const atBottom = useRef(true);
  const lastMarked = useRef("");
  const marking = useRef("");
  /** The last read receipt sent from this visit, settled once the server has it. */
  const lastRead = useRef<Promise<unknown> | null>(null);
  const activeOnScreen = useRef(Boolean(initialId));
  const participantsRef = useRef(participants);
  const conversationsRef = useRef(conversations);
  useEffect(() => { messagesRef.current = base; },[base]);
  useEffect(() => { participantsRef.current = participants; },[participants]);
  useEffect(() => { conversationsRef.current = conversations; },[conversations]);

  const refreshConversations = useCallback(() => oncePerList(meId, async () => {
    const [cs,ps,counts] = await Promise.all([
      supabase.from("conversations").select("id,type,name,last_message_at,last_message_preview"),
      supabase.from("conversation_participants").select("conversation_id,profile_id,is_admin"),
      supabase.rpc("unread_counts"),
    ]);
    if (cs.error || ps.error || counts.error) return;
    const list = summarize(cs.data || [],ps.data || [],counts.data || [],meId);
    setConversations(list);
    if (selectedRef.current && !list.some(c=>c.id===selectedRef.current)) {
      selectedRef.current=""; generation.current++; messagesRef.current=[];setSelected(""); setBase([]); setPinnedMessages([]);setParticipants([]);setLoading(false);setUnreadAfter(null);setActiveConversation(null);
    }
  }),[supabase,meId,setActiveConversation,oncePerList]);

  const enrich = useCallback(async (messages:Message[]):Promise<LiveMessage[]> => {
    if (!messages.length || !await capabilityReady.current) return messages;
    const ids = messages.map(m=>m.id);
    const [reactions,pins] = await Promise.all([
      supabase.from("message_reactions").select("*").in("message_id",ids),
      supabase.from("conversation_pins").select("*").in("message_id",ids),
    ]);
    if (reactions.error || pins.error) throw new Error("Could not refresh message actions.");
    return messages.map(m=>({
      ...m,reply:m.reply_to_id || undefined,edited:Boolean(m.edited_at),deleted:Boolean(m.deleted_at),
      reactions:(reactions.data || []).filter(r=>r.message_id===m.id) as Reaction[],
      pinned:(pins.data || []).some(p=>p.message_id===m.id),
      pinnedBy:(pins.data || []).find(p=>p.message_id===m.id)?.pinned_by,
    }));
  },[supabase]);

  /**
   * The shape enrich() gives a message, built from the row alone. Right for a
   * message that has just been created (nobody can have reacted to or pinned
   * it yet) and for a new version of one already on screen, whose reactions
   * and pin carry over — so neither costs the two lookups enrich() makes.
   */
  const fresh = useCallback((message:Message, existing?:LiveMessage):LiveMessage => {
    return {...message,reply:message.reply_to_id || undefined,edited:Boolean(message.edited_at),deleted:Boolean(message.deleted_at),
      reactions:existing?.reactions ?? [],pinned:existing?.pinned ?? false,pinnedBy:existing?.pinnedBy};
  },[]);

  const markRead = useCallback(async () => {
    const id = selectedRef.current;
    const latest = messagesRef.current.at(-1);
    if (!id || !latest || latest.conversation_id!==id || windowedRef.current || !atBottom.current || !activeOnScreen.current || !portalIsFocused() || lastMarked.current===latest.id || marking.current===latest.id) return;
    marking.current = latest.id;
    const sent = (capability.current
      ? supabase.rpc("mark_chat_read_through",{conv_id:id,message_id:latest.id})
      : supabase.rpc("mark_conversation_read",{conv_id:id})).then(r => r, () => ({error:true}));
    lastRead.current = Promise.resolve(sent);
    const result = await sent;
    if (marking.current===latest.id) marking.current = "";
    if (!result.error && selectedRef.current===id) {
      lastMarked.current=latest.id; markConversationRead(id);
      setConversations(cs=>cs.map(c=>c.id===id ? {...c,unread:0}:c));
    }
  },[supabase,markConversationRead]);

  const refreshPins = useCallback(async () => {
    const id = selectedRef.current, gen = generation.current;
    if (!id || !await capabilityReady.current) return;
    const pins=await supabase.from("conversation_pins").select("message_id,pinned_by,messages!inner(*)").eq("messages.conversation_id",id).order("created_at",{ascending:false}).limit(100);
    if (pins.error || selectedRef.current!==id || generation.current!==gen) return;
    setPinnedMessages((pins.data || []).flatMap(p=>{
      const message = p.messages as unknown as Message;
      return message && !message.deleted_at ? [{...message,pinned:true,pinnedBy:p.pinned_by}]:[];
    }));
  },[supabase]);

  /**
   * Bring the open thread up to date. Membership is verified first; then the
   * visible page and the pins are read together and the messages are shown at
   * once. Reactions and pin flags follow and can never hold the text back.
   * Older loaded pages are re-read only after a reconnect (`deep`), in the
   * background: while the socket is up their changes arrive as events.
   */
  const load = useCallback(async (initialLoad:boolean) => {
    const id = selectedRef.current, gen = generation.current;
    if (!id) return;
    const signal = (reads.current ??= new AbortController()).signal;
    const open = () => selectedRef.current===id && generation.current===gen;
    const wasDeep = deep.current; deep.current = false;
    try {
      const parts = await supabase.from("conversation_participants").select("profile_id,last_read_at,joined_at,is_admin").eq("conversation_id",id).abortSignal(signal);
      if (!open()) return;
      if (parts.error) throw new Error("Could not load conversation members.");
      if (!parts.data?.some(p=>p.profile_id===meId)) {
        selectedRef.current="";generation.current++;messagesRef.current=[];setSelected(""); setBase([]);setPinnedMessages([]);setParticipants([]);setLoading(false);setUnreadAfter(null);setActiveConversation(null);
        setLoadError("This conversation is no longer available."); return;
      }
      setParticipants(parts.data as Participant[]);
      if (initialLoad) setUnreadAfter(parts.data.find(p=>p.profile_id===meId)?.last_read_at || null);
      void refreshPins();

      const reread = async (ids:string[]) => {
        const result = await supabase.from("messages").select("*").eq("conversation_id",id).in("id",ids).abortSignal(signal);
        if (!open()) return;
        if (result.error) throw new Error("Could not refresh history.");
        const found = new Set((result.data || []).map(m=>m.id)), asked = new Set(ids);
        show((result.data || []) as Message[], ms=>ms.filter(m=>!asked.has(m.id) || found.has(m.id)));
        await decorate(result.data as Message[]);
      };
      // Lays the rows just read over what is on screen. An edit or deletion that
      // arrived live while they were being read is newer, so it stays.
      const show = (rows:Message[], keep:(ms:LiveMessage[])=>LiveMessage[] = ms=>ms) => setBase(ms=>{
        const known = new Map(ms.map(m=>[m.id,m]));
        return mergeMessages(keep(ms),rows.map(row=>{ const now=known.get(row.id); return now && version(now)>version(row) ? now : fresh(row,now); }));
      });
      // Reactions and pin flags are extras: a failure leaves the thread readable.
      const decorate = async (rows:Message[]) => {
        let seq:number, tries = 0, extra:Map<string,LiveMessage>;
        do { // read again if someone reacted or pinned meanwhile
          seq = extrasSequence.current;
          extra = new Map((await enrich(rows).catch(()=>[] as LiveMessage[])).map(m=>[m.id,m]));
        } while (open() && seq!==extrasSequence.current && ++tries<3);
        if (open() && extra.size && capability.current) setBase(ms=>ms.map(m=>{ const e=extra.get(m.id); return e ? {...m,reactions:e.reactions,pinned:e.pinned,pinnedBy:e.pinnedBy} : m; }));
      };

      if (windowedRef.current) {
        const ids = messagesRef.current.map(m=>m.id);
        for (let i=0;i<ids.length && open();i+=100) await reread(ids.slice(i,i+100));
        if (open()) setLoadError("");
        return;
      }
      const seq = syncSequence.current;
      const result = await supabase.from("messages").select("*").eq("conversation_id",id)
        .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(50).abortSignal(signal);
      if (!open()) return;
      if (result.error) throw new Error("Could not load messages. Your draft is safe.");
      const rows = (result.data || []) as Message[], latestIds = new Set(rows.map(m=>m.id));
      const loaded = messagesRef.current.filter(m=>m.conversation_id===id);
      const older = loaded.filter(m=>!latestIds.has(m.id));
      setLoadError(""); setLoading(false);
      if (windowedRef.current) return;
      if (rows.length===50 && loaded.length && older.length===loaded.length) {
        // More than a page was missed: the newest page no longer touches the
        // loaded one. Never show the two as if they were continuous.
        if (!atBottom.current) { windowedRef.current=true; setWindowed(true); return; }
        setBase(mergeMessages([],rows.map(row=>fresh(row)))); setHasOlder(true);
      } else {
        // A message in the page's range that the server no longer returns is gone,
        // unless it only just arrived live.
        const from = rows.length===50 ? rows[49].created_at : "", settled = syncSequence.current===seq;
        show(rows, ms=>settled ? ms.filter(m=>latestIds.has(m.id) || m.created_at<from) : ms);
        if (initialLoad) setHasOlder(rows.length===50);
      }
      await decorate(rows);
      if (wasDeep) {
        const ids = older.map(m=>m.id).reverse();
        for (let i=0;i<ids.length && open() && !windowedRef.current;i+=100) await reread(ids.slice(i,i+100));
      }
    } catch(e) { if(wasDeep) deep.current=true; if(open()) setLoadError(e instanceof Error ? e.message : "Could not refresh messages."); }
    finally { if(open()) setLoading(false); }
  },[supabase,meId,enrich,fresh,refreshPins,setActiveConversation]);
  const sync = useCallback((initialLoad=false) => oncePerThread(`${selectedRef.current}:${generation.current}`,()=>load(initialLoad)),[oncePerThread,load]);

  const refreshParticipants = useCallback(async () => {
    const id = selectedRef.current, gen = generation.current;
    if (!id) return;
    const parts = await supabase.from("conversation_participants").select("profile_id,last_read_at,joined_at,is_admin").eq("conversation_id",id);
    if (parts.error || !parts.data || selectedRef.current!==id || generation.current!==gen) return;
    setParticipants(parts.data as Participant[]);
  },[supabase]);

  /** Everything still being read for the thread on screen is now obsolete. */
  const drop = useCallback(() => { reads.current?.abort(); reads.current=null; generation.current++; },[]);

  const select = useCallback((id:string) => {
    drop(); setLoadError("");
    selectedRef.current=id; messagesRef.current=[]; lastMarked.current="";windowedRef.current=false;setWindowed(false);setPinnedMessages([]);
    setSelected(id); setBase([]); setParticipants([]); setUnreadAfter(null); setLoading(Boolean(id)); setHasOlder(false); setOlderBusy(false);
    activeOnScreen.current=Boolean(id); atBottom.current=true;
    setActiveConversation(id || null);
    window.history.replaceState(null,"",id ? `/chat?c=${encodeURIComponent(id)}` : "/chat");
    void sync(true);
  },[sync,drop,setActiveConversation]);

  const showMessage = useCallback(async (messageId:string) => {
    const id=selectedRef.current, gen=generation.current;
    const target=await supabase.from("messages").select("*").eq("conversation_id",id).eq("id",messageId).maybeSingle();
    if(target.error || !target.data || generation.current!==gen) return false;
    const stamp=target.data.created_at;
    const [before,after]=await Promise.all([
      supabase.from("messages").select("*").eq("conversation_id",id).or(`created_at.lt.${stamp},and(created_at.eq.${stamp},id.lt.${messageId})`).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(25),
      supabase.from("messages").select("*").eq("conversation_id",id).or(`created_at.gt.${stamp},and(created_at.eq.${stamp},id.gt.${messageId})`).order("created_at").order("id").limit(25),
    ]);
    if(before.error || after.error || generation.current!==gen) return false;
    const rows=await enrich([...(before.data || []),target.data,...(after.data || [])] as Message[]);
    if(generation.current!==gen) return false;
    syncSequence.current++;windowedRef.current=true;setWindowed(true);atBottom.current=false;
    setBase(mergeMessages([],rows));setHasOlder((before.data?.length || 0)===25);return true;
  },[supabase,enrich]);
  const latest = useCallback(async()=>{
    drop();
    windowedRef.current=false;setWindowed(false);atBottom.current=true;setLoading(true);setOlderBusy(false);
    messagesRef.current=[];setBase([]);await sync(true);
  },[sync,drop]);

  const loadOlder = useCallback(async () => {
    const first = messagesRef.current[0], id=selectedRef.current,gen=generation.current;
    if (!first || !id || olderBusy) return;
    setOlderBusy(true);
    try {
      const result = await supabase.from("messages").select("*").eq("conversation_id",id)
        .or(`created_at.lt.${first.created_at},and(created_at.eq.${first.created_at},id.lt.${first.id})`)
        .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(50);
      if(result.error) throw new Error("Could not load older messages.");
      const rows=await enrich((result.data || []) as Message[]);
      if(selectedRef.current===id && generation.current===gen) { syncSequence.current++;setBase(ms=>mergeMessages(ms,rows)); setHasOlder(rows.length===50); }
    } catch(e) { if(generation.current===gen) setLoadError(e instanceof Error ? e.message : "Could not load history."); }
    finally { if(generation.current===gen) setOlderBusy(false); }
  },[supabase,enrich,olderBusy]);

  // The list follows a change by at most 200 ms; a burst costs one refresh.
  const listTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queueList = useCallback(() => {
    listTimer.current ??= setTimeout(() => { listTimer.current=undefined; void refreshConversations(); },200);
  },[refreshConversations]);

  const accept = useCallback((message:Message) => {
    if (selectedRef.current===message.conversation_id && (!windowedRef.current || messagesRef.current.some(m=>m.id===message.id))) {
      syncSequence.current++;setBase(ms=>mergeMessages(ms,[fresh(message,ms.find(m=>m.id===message.id))]));
    }
    queueList();
  },[fresh,queueList]);

  useEffect(() => {
    let cancelled=false;
    // The first page doesn't wait for this answer; only reactions and pins do.
    capabilityReady.current=Promise.resolve(supabase.rpc("chat_capabilities")).then(result=>{
      const ok=!result.error && result.data===1;
      if(!cancelled) {capability.current=ok; setAdvanced(ok);}
      return ok;
    },()=>false);
    if(selectedRef.current) void sync(true);
    return ()=>{cancelled=true;drop();};
  },[supabase,sync,drop]);
  useEffect(() => {
    // Realtime already pushes every change, so each one is applied as narrowly
    // as it allows. A full re-sync of the open thread (its latest page, pins,
    // reactions and members) re-downloads dozens of rows per participant, so it
    // is kept for changes that can't be applied piecemeal, for reconnects, and
    // as a slow safety net — not for every message someone sends.
    let syncTimer:ReturnType<typeof setTimeout> | undefined;
    let pinsTimer:ReturnType<typeof setTimeout> | undefined;
    const queuePins=()=>{ clearTimeout(pinsTimer); pinsTimer=setTimeout(()=>{void refreshPins();},200); };
    let connected=false;
    let lastFull=0;
    const refresh=()=>{ lastFull=Date.now(); syncTimer??=setTimeout(()=>{syncTimer=undefined;void sync();},200); queueList(); };
    const inOpenThread=(row:unknown)=>Boolean(selectedRef.current) && (row as {conversation_id?:string} | null)?.conversation_id===selectedRef.current;
    // A new message in the open thread arrives complete in the event payload, so
    // merge it directly. The list (order, preview, unread) follows from the
    // conversations UPDATE that the message trigger fires alongside it.
    const mergeIncoming=(message:Message)=>{
      if(!inOpenThread(message) || messagesRef.current.some(m=>m.id===message.id)) return; // already on screen (e.g. our own send)
      if(windowedRef.current) return;
      syncSequence.current++;setBase(ms=>ms.some(m=>m.id===message.id) ? ms : mergeMessages(ms,[fresh(message)]));
    };
    const channel=supabase.channel(`chat-live-${meId}`);
    channel.on("postgres_changes",{event:"INSERT",schema:"public",table:"messages"},payload=>{
      if(inOpenThread(payload.new)) mergeIncoming(payload.new as Message); else queueList();
    });
    // Edits and soft-deletes arrive as the full row too. (Postgres leaves out a
    // long, unchanged body; then the row has to be read.)
    channel.on("postgres_changes",{event:"UPDATE",schema:"public",table:"messages"},payload=>{
      const row=payload.new as Message;
      if(inOpenThread(row)) {
        if(typeof row.body!=="string" || !Array.isArray(row.attachments)) refresh();
        else {
          syncSequence.current++;setBase(ms=>ms.map(m=>m.id===row.id && version(m)<=version(row) ? fresh(row,m) : m));
          if(pinnedRef.current.some(m=>m.id===row.id)) queuePins();
        }
      }
      queueList();
    });
    channel.on("postgres_changes",{event:"DELETE",schema:"public",table:"messages"},refresh);
    channel.on("postgres_changes",{event:"*",schema:"public",table:"conversations"},queueList);

    // Membership and read receipts. A read (a participants UPDATE) used to
    // re-sync the whole open thread for every member who had chat open — one
    // group message cost each viewer ~150 requests. The payload carries the
    // full row, so it is applied in place. Other people's reads only matter in
    // the open thread, and those arrive on the thread channel below (filtered
    // server-side to that conversation); here only MY rows come through.
    const patchParticipant=(row:Participant & {conversation_id:string})=>{
      if(row.conversation_id!==selectedRef.current) return false;
      if(!participantsRef.current.some(p=>p.profile_id===row.profile_id)) return false;
      setParticipants(ps=>ps.map(p=>p.profile_id===row.profile_id ? {...p,last_read_at:row.last_read_at,joined_at:row.joined_at,is_admin:row.is_admin}:p));
      return true;
    };
    channel.on("postgres_changes",{event:"UPDATE",schema:"public",table:"conversation_participants",filter:`profile_id=eq.${meId}`},payload=>{
      const row=payload.new as Participant & {conversation_id:string};
      if(row.profile_id!==meId) return;
      const known=participantsRef.current.find(p=>p.profile_id===meId);
      // My own read of the thread on screen: markRead has already cleared its
      // unread count. Anything else (a read on another device, an admin
      // change) moves the list.
      if(row.conversation_id===selectedRef.current && known && known.is_admin===row.is_admin) patchParticipant(row);
      else { patchParticipant(row); queueList(); }
    });
    channel.on("postgres_changes",{event:"INSERT",schema:"public",table:"conversation_participants"},payload=>{
      const row=payload.new as Participant & {conversation_id:string};
      if(row.conversation_id===selectedRef.current && row.profile_id!==meId) setParticipants(ps=>ps.some(p=>p.profile_id===row.profile_id) ? ps : [...ps,{profile_id:row.profile_id,last_read_at:row.last_read_at,joined_at:row.joined_at,is_admin:row.is_admin}]);
      queueList();
    });
    // DELETE events skip RLS, so they reach every chat client: ignore the ones
    // for conversations this person isn't in.
    channel.on("postgres_changes",{event:"DELETE",schema:"public",table:"conversation_participants"},payload=>{
      const old=payload.old as {conversation_id?:string;profile_id?:string};
      if(!old.conversation_id || !old.profile_id) { refresh(); return; }
      if(old.profile_id===meId) { if(old.conversation_id===selectedRef.current) refresh(); else queueList(); return; }
      if(old.conversation_id===selectedRef.current) setParticipants(ps=>ps.filter(p=>p.profile_id!==old.profile_id));
      if(conversationsRef.current.some(c=>c.id===old.conversation_id)) queueList();
    });

    // Reactions carry their whole key (message, person, emoji) in the payload,
    // so they are added or removed on the loaded message directly. One for a
    // message that isn't loaded changes nothing on screen.
    channel.on("postgres_changes",{event:"*",schema:"public",table:"message_reactions"},payload=>{
      if(!capability.current) return;
      const add=payload.eventType==="INSERT", r=(add ? payload.new : payload.old) as Partial<Reaction>;
      if(!r.message_id || !r.profile_id || !r.emoji) { if(payload.eventType!=="UPDATE") refresh(); return; }
      if(!messagesRef.current.some(m=>m.id===r.message_id)) return;
      extrasSequence.current++;
      const same=(x:Reaction)=>x.message_id===r.message_id && x.profile_id===r.profile_id && x.emoji===r.emoji;
      setBase(ms=>ms.map(m=>{
        if(m.id!==r.message_id) return m;
        const list=m.reactions ?? [];
        if(add) return list.some(same) ? m : {...m,reactions:[...list,{message_id:r.message_id!,profile_id:r.profile_id!,emoji:r.emoji!}]};
        return list.some(same) ? {...m,reactions:list.filter(x=>!same(x))} : m;
      }));
    });
    // Pins: flag the loaded message at once; the pinned strip needs the pinned
    // message's text, so re-read just that list (one query, not a re-sync).
    channel.on("postgres_changes",{event:"*",schema:"public",table:"conversation_pins"},payload=>{
      if(!capability.current || !selectedRef.current) return;
      const pinned=payload.eventType==="INSERT", row=(pinned ? payload.new : payload.old) as {message_id?:string;pinned_by?:string};
      if(!row.message_id) { queuePins(); return; }
      extrasSequence.current++;
      const loaded=messagesRef.current.some(m=>m.id===row.message_id);
      // An unpin (DELETE, which skips RLS) of something neither loaded here nor
      // in this thread's pinned list can't change what's on screen.
      if(!pinned && !loaded && !pinnedRef.current.some(m=>m.id===row.message_id)) return;
      if(loaded) setBase(ms=>ms.map(m=>m.id===row.message_id ? {...m,pinned,pinnedBy:pinned ? row.pinned_by : undefined}:m));
      queuePins();
    });
    // A profile edit arrives as the full row, so patch that one person rather
    // than every chat client re-downloading the whole directory.
    channel.on("postgres_changes",{event:"UPDATE",schema:"public",table:"profiles"},payload=>{
      const p=payload.new as {id?:string;full_name:string|null;email:string;deactivated_at:string|null;color:string|null;avatar_path:string|null;post:string|null};
      if(!p?.id || !p.email) return;
      const entry={id:p.id,name:p.full_name||p.email,email:p.email,active:!p.deactivated_at,color:p.color,avatarPath:p.avatar_path,post:p.post};
      setDirectory(d=>d.some(x=>x.id===entry.id) ? d.map(x=>x.id===entry.id ? entry : x) : [...d,entry]);
    });
    channel.subscribe(status=>{
      connected=status==="SUBSCRIBED";
      setConnection(connected ? "Connected" : "Reconnecting");
      // Catch up on anything missed while the socket was down.
      if(connected) { deep.current=true; refresh(); }
    });
    // Coming back to the tab re-syncs only if realtime is down or it has been a
    // while; alt-tabbing back after a few seconds has missed nothing.
    const onReturn=()=>{
      if(!portalIsFocused()) return;
      if(!connected || Date.now()-lastFull>60_000) refresh();
      void markRead();
    };
    // Polling is a fallback for a dead socket, plus a slow safety net for an
    // event realtime might drop — not the way changes normally arrive.
    const interval=setInterval(()=>{
      if(!portalIsFocused()) return;
      if(!connected || Date.now()-lastFull>300_000) refresh();
    },15000);
    window.addEventListener("online",onReturn); window.addEventListener("focus",onReturn); document.addEventListener("visibilitychange",onReturn);
    return ()=>{clearTimeout(syncTimer);clearTimeout(listTimer.current);listTimer.current=undefined;clearTimeout(pinsTimer);clearInterval(interval);void supabase.removeChannel(channel);window.removeEventListener("online",onReturn);window.removeEventListener("focus",onReturn);document.removeEventListener("visibilitychange",onReturn);};
  },[supabase,meId,sync,queueList,markRead,fresh,refreshPins]);
  // Other members' read receipts for the conversation on screen, filtered by
  // the realtime server so a client only receives the reads it can display
  // (the "Seen by" line of the open thread) — not every read in every group it
  // belongs to. On (re)joining, re-read the members once to cover the gap.
  useEffect(()=>{
    if(!selected) return;
    const channel=supabase.channel(`chat-thread-${meId}-${selected}`);
    channel.on("postgres_changes",{event:"UPDATE",schema:"public",table:"conversation_participants",filter:`conversation_id=eq.${selected}`},payload=>{
      const row=payload.new as Participant & {conversation_id:string};
      if(row.conversation_id!==selectedRef.current || !participantsRef.current.some(p=>p.profile_id===row.profile_id)) return;
      setParticipants(ps=>ps.map(p=>p.profile_id===row.profile_id ? {...p,last_read_at:row.last_read_at,joined_at:row.joined_at,is_admin:row.is_admin}:p));
    });
    channel.subscribe(status=>{ if(status==="SUBSCRIBED") void refreshParticipants(); });
    return ()=>{void supabase.removeChannel(channel);};
  },[supabase,meId,selected,refreshParticipants]);
  useEffect(()=>{void markRead();},[base,markRead]);
  useEffect(()=>()=>setActiveConversation(null),[setActiveConversation]);
  // Back and Forward show the page as it was, with the unread counts from before
  // this visit. So if something was read, refresh the page they lead to, once.
  // Links fetch their page anyway, and the open chat is never refreshed.
  useEffect(()=>{
    let traversed=false;
    const onPop=()=>{traversed=true;};
    window.addEventListener("popstate",onPop);
    // The router hears the event first and can unmount the chat before onPop
    // runs, so look once the event is over.
    return ()=>{setTimeout(()=>{
      window.removeEventListener("popstate",onPop);
      if(traversed) void lastRead.current?.then(()=>router.refresh());
    });};
  },[router]);
  const setAtBottom = (value:boolean) => {atBottom.current=value;setActiveConversation(value && !windowedRef.current ? selectedRef.current || null : null);};
  return {supabase,conversations,directory,selected,base,loading,loadError,advanced,connection,participants,unreadAfter,pinnedMessages,windowed,hasOlder,olderBusy,select,sync,loadOlder,accept,refreshConversations,markRead,setAtBottom,showMessage,latest};
}
