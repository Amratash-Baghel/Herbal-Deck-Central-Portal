"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { loadShellStats, type ShellScope, type ShellStats } from "@/lib/shell-stats";
import { localDateISO } from "@/lib/time";

type Value = { stats: ShellStats | null; attendance: boolean };
const Context = createContext<Value>({ stats: null, attendance: false });
export const useShellStats = () => useContext(Context);

const FRESH_MS = 60_000;

/**
 * Holds the shell's numbers. The first set is streamed by the layout (nothing
 * waits for it); after that they are re-read when you change page or come back
 * to the tab, at most once a minute, because a layout is not re-rendered on
 * client-side navigation.
 */
export function ShellStatsProvider({
  scope,
  initial,
  children,
}: {
  scope: ShellScope;
  initial: Promise<ShellStats | null>;
  children: React.ReactNode;
}) {
  const [stats, setStats] = useState<ShellStats | null>(null);
  const pathname = usePathname();
  const readAt = useRef(0);

  useEffect(() => {
    let live = true;
    readAt.current = Date.now();
    void initial.then((s) => live && s && setStats(s));
    return () => {
      live = false;
    };
  }, [initial]);

  useEffect(() => {
    let live = true;
    const refresh = async () => {
      if (document.hidden || Date.now() - readAt.current < FRESH_MS) return;
      readAt.current = Date.now();
      const next = await loadShellStats(createClient(), scope, localDateISO()).catch(() => null);
      // Keep the last known value of anything that could not be read this time.
      if (live && next)
        setStats((old) => ({
          openTasks: next.openTasks ?? old?.openTasks ?? null,
          inToday: next.inToday ?? old?.inToday ?? null,
          staff: next.staff ?? old?.staff ?? null,
          chats: next.chats ?? old?.chats ?? null,
        }));
    };
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pathname, scope]);

  return <Context.Provider value={{ stats, attendance: scope.attendance !== null }}>{children}</Context.Provider>;
}
