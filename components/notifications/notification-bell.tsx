"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useNotifications } from "@/components/notifications/notifications-provider";
import { NotificationTypeIcon } from "@/components/notifications/notification-icon";
import { BellIcon, SpeakerIcon, SpeakerOffIcon } from "@/components/icons";
import { openAlert } from "@/lib/navigation-intent";
import { timeAgo } from "@/lib/time";
import type { Notification } from "@/lib/types";

/**
 * The notification bell: an unread badge plus a dropdown of recent items.
 * Clicking an item marks it read and navigates to wherever it points (a chat
 * thread, the clearing queue, …). Rendered in the header toolbar (and the
 * mobile top bar); the panel hangs below it on desktop and is a sheet on mobile.
 */
export function NotificationBell({ compact = false }: { compact?: boolean }) {
  const {
    notifications,
    unreadCount,
    markRead,
    markAllRead,
    desktopPermission,
    enableDesktopNotifications,
    soundMuted,
    toggleSound,
  } = useNotifications();
  const [open, setOpen] = useState(false);
  const router = useRouter();

  const recent = notifications.slice(0, 20);

  function open_(n: Notification) {
    markRead(n.id);
    setOpen(false);
    if (n.link) openAlert(router, n.link);
  }

  // Close the panel on resize/Escape — deliberately NOT on scroll. The panel is
  // `fixed` at static viewport coords and reads no anchor rect, so it cannot
  // drift; a capture-phase scroll listener here fired on the list's OWN scroll
  // (capture runs root → target, so window sees a descendant's scroll even
  // though scroll doesn't bubble) and slammed the panel shut the instant you
  // tried to read past the third notification.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
        className={`relative inline-flex shrink-0 items-center justify-center rounded-full border bg-card p-0 text-foreground transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          compact ? "h-10 w-10" : "h-[46px] w-[46px]"
        }`}
      >
        <span className={`inline-flex items-center justify-center rounded-full border-[1.5px] border-dashed ${compact ? "h-8 w-8" : "h-9 w-9"}`}>
          <BellIcon className="h-[15px] w-[15px]" />
        </span>
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[10.5px] font-bold leading-none text-white">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <>
            {/* Click-away backdrop. Rendered in a portal to <body> at a high
                z-index so, like the task PopoverMenu, the panel escapes the
                sidebar's stacking context and never bleeds into the content
                behind it. */}
            <button
              type="button"
              aria-hidden="true"
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-[100] cursor-default"
            />
            <div className="fixed left-3 right-3 top-16 z-[101] w-auto rounded-2xl border bg-card shadow-lg md:left-auto md:right-8 md:top-24 md:w-96">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <p className="text-sm font-semibold tracking-tight">Notifications</p>
              <div className="flex items-center gap-3">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="text-xs font-medium text-primary transition hover:underline"
                  >
                    Mark all read
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleSound}
                  aria-pressed={!soundMuted}
                  aria-label={soundMuted ? "Unmute alert sound" : "Mute alert sound"}
                  title={soundMuted ? "Alert sound off" : "Alert sound on"}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"
                >
                  {soundMuted ? (
                    <SpeakerOffIcon className="h-4 w-4" />
                  ) : (
                    <SpeakerIcon className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {desktopPermission === "default" && (
              <button
                type="button"
                onClick={enableDesktopNotifications}
                className="block w-full border-b px-4 py-3 text-left transition hover:bg-accent"
              >
                <span className="block text-sm font-medium text-primary">
                  Turn on desktop notifications
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Get alerted when the portal is minimised or in another tab.
                </span>
              </button>
            )}
            {desktopPermission === "denied" && (
              <p className="border-b px-4 py-3 text-xs text-muted-foreground">
                Desktop notifications are blocked for this site. Re-enable them in
                your browser&apos;s site settings to be alerted in other tabs.
              </p>
            )}

            <ul className="max-h-[60vh] divide-y overflow-y-auto overscroll-contain md:max-h-[28rem]">
              {recent.length === 0 && (
                <li className="px-4 py-10 text-center text-sm text-muted-foreground">
                  You&apos;re all caught up.
                </li>
              )}
              {recent.map((n) => {
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => open_(n)}
                      className={`flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-accent ${
                        n.read_at ? "opacity-70" : ""
                      }`}
                    >
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-primary dark:text-ring">
                        <NotificationTypeIcon type={n.type} className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium">
                            {n.title}
                          </span>
                          {!n.read_at && (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                          )}
                        </span>
                        {n.body && (
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                            {n.body}
                          </span>
                        )}
                        <span className="mt-0.5 block text-[11px] text-muted-foreground">
                          {timeAgo(n.created_at)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          </>,
          document.body,
        )}
    </div>
  );
}
