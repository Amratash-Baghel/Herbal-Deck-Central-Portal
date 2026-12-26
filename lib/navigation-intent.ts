"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

type Router = ReturnType<typeof useRouter>;

/** Something changed that the pages the router still holds don't show. */
let outdated = false;
/** Call when news arrives live. The next link used drops the kept pages first (nothing is fetched until then). */
export const markOutdated = () => {
  outdated = true;
};

/** Long enough that a pointer sweeping across the menu asks for nothing. */
const DWELL_MS = 60;

/**
 * Starts loading a menu or tab page when the pointer rests on its link, when the
 * keyboard reaches it, or at the press, so most of the wait is over by the click.
 * The router keeps the result for 30s (staleTimes in next.config.ts) and doesn't
 * ask again for a page it still holds.
 */
export function usePrefetchOnIntent() {
  const router = useRouter();
  useEffect(() => {
    const dropOld = () => {
      if (!outdated) return;
      outdated = false;
      router.refresh();
    };
    // Any link, however it is used, and before its own click handler runs.
    const onClick = (e: Event) => {
      if ((e.target as Element | null)?.closest?.('a[href^="/"]')) dropOld();
    };
    document.addEventListener("click", onClick, true);
    const stop = () => document.removeEventListener("click", onClick, true);
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return stop;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over: string | null = null;
    const onIntent = (e: Event) => {
      const href = (e.target as Element | null)?.closest?.('nav a[href^="/"]')?.getAttribute("href") ?? null;
      const press = e.type === "pointerdown";
      if (href === over && !press) return;
      over = href;
      clearTimeout(timer);
      if (!href || href === location.pathname) return;
      const load = () => {
        dropOld();
        router.prefetch(href, { kind: "full" });
      };
      if (press) load();
      else timer = setTimeout(load, DWELL_MS);
    };
    const events = ["pointerover", "focusin", "pointerdown"] as const;
    events.forEach((n) => document.addEventListener(n, onIntent, { passive: true }));
    return () => {
      stop();
      clearTimeout(timer);
      events.forEach((n) => document.removeEventListener(n, onIntent));
    };
  }, [router]);
}

/** Opens what an alert is about. The alert is news, so nothing kept from before it is shown. */
export function openAlert(router: Router, link: string) {
  router.refresh();
  router.push(link);
}
