"use client";

import { useSyncExternalStore } from "react";
import { setTheme } from "@/lib/theme-switch";
import type { Theme } from "@/lib/themes";

/**
 * Studio 23's 58×32 theme switch. The source of truth is the `dark` class on
 * <html> (set pre-paint by the inline script in the root layout), read through
 * useSyncExternalStore so there is no hydration mismatch. The knob position and
 * the sun/moon glyph are driven purely by CSS (`.dark`), so the switch itself
 * is already correct in the new-theme snapshot with no React render in between.
 */
function subscribe(callback: () => void) {
  window.addEventListener("themechange", callback);
  return () => window.removeEventListener("themechange", callback);
}
const getSnapshot = (): Theme => (document.documentElement.classList.contains("dark") ? "dark" : "light");
const getServerSnapshot = (): Theme => "light";

export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const dark = theme === "dark";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark theme"
      onClick={(e) => setTheme(dark ? "light" : "dark", e.currentTarget)}
      className={`flex h-8 w-[58px] shrink-0 cursor-pointer items-center justify-start rounded-full border-0 bg-[#141620] p-[3px] shadow-[inset_0_0_0_1px_rgba(255,255,255,.14)] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:justify-end ${className}`}
    >
      <span className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-full bg-white text-[#141620]">
        <svg className="dark:hidden" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
        <svg className="hidden dark:block" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
        </svg>
      </span>
    </button>
  );
}
