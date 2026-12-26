"use client";

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { navItems } from "@/lib/navigation";
import { Logo } from "@/components/logo";
import { Avatar } from "@/components/avatar";
import { useShellStats } from "@/components/shell-stats";
import { previewText } from "@/components/chat/chat-model";
import { useNotifications } from "@/components/notifications/notifications-provider";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { ChatIcon, LogoutIcon, SendIcon } from "@/components/icons";
import { NavPending } from "@/components/nav-pending";
import { usePrefetchOnIntent } from "@/lib/navigation-intent";
import { leave, movePill, reduced, stay } from "@/lib/motion";
import type { Profile } from "@/lib/types";

const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/**
 * The Studio 23 sidebar: logo, the nav with a single sliding pill, a chat card,
 * and the profile / log out footer. Which items show is unchanged — the
 * permission flags come from the dashboard layout exactly as before.
 *
 * A sidebar click requests the page immediately and plays the exit meanwhile;
 * the enter plays in DashboardMain when the new route commits. Modified clicks, a
 * reduced-motion preference and the current route fall back to a plain <Link>.
 * The open-task badge and the chat preview come from ShellStatsProvider.
 */
export function Sidebar({
  profile,
  canManageUsers,
  canViewReports,
}: {
  profile: Profile;
  canManageUsers: boolean;
  canViewReports: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  usePrefetchOnIntent();
  const { notifications } = useNotifications();
  const { stats } = useShellStats();
  const chats = notifications.filter(n=>!n.read_at && (n.type==="message" || n.type==="mention"));
  // Newest at the bottom, the way a thread reads.
  const recent = [...(stats?.chats ?? [])].reverse();
  const [open, setOpen] = useState(false);
  // The destination of a sidebar click, until the route has committed: the pill
  // moves at once. `from` ties it to the pathname it was clicked on.
  const [target, setTarget] = useState<{ href: string; from: string } | null>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const keyRef = useRef<string | null>(null);
  const targetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const visibleItems = navItems.filter((item) => {
    if (item.managerOnly && !canManageUsers) return false;
    if (item.reportViewerOnly && !canViewReports) return false;
    return true;
  });

  const shown = target && target.from === pathname ? target.href : pathname;
  const key = visibleItems.find((i) => isActive(shown, i.href))?.href ?? null;

  useLayoutEffect(() => {
    const nav = navRef.current;
    const pill = pillRef.current;
    keyRef.current = key;
    if (!nav || !pill) return;
    movePill(nav, pill, key, placed.current);
    placed.current = true;
    nav.setAttribute("data-pill-ready", "");
  }, [key, open]);

  // Keep the pill on its row when the font loads or the window (and so the layout) changes.
  useEffect(() => {
    const snap = () => {
      if (navRef.current && pillRef.current) movePill(navRef.current, pillRef.current, keyRef.current, false);
    };
    window.addEventListener("resize", snap);
    document.fonts?.ready.then(snap);
    return () => window.removeEventListener("resize", snap);
  }, []);

  function onNavClick(e: MouseEvent<HTMLAnchorElement>, href: string) {
    setOpen(false);
    const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
    const main = document.getElementById("s23-main");
    if (!plain || e.defaultPrevented || reduced() || !main) return;
    clearTimeout(targetTimer.current);
    if (href === pathname) {
      stay();
      setTarget(null);
      return;
    }
    e.preventDefault();
    setTarget({ href, from: pathname });
    targetTimer.current = setTimeout(() => setTarget(null), 5000);
    // The exit plays while the next page is already being fetched.
    leave(main, pathname, href);
    router.push(href);
  }

  const profileActive = isActive(pathname, "/profile");

  return (
    <aside className="[overflow-anchor:none] s23-side box-border flex w-full flex-col gap-1 rounded-[30px] border bg-sidebar px-3.5 pb-4 pt-[22px] md:w-[232px] md:flex-none lg:min-h-[790px]">
      {/* Brand + (phones) the controls that live in the toolbar on desktop */}
      <div className="flex items-center justify-between px-2 pb-3 md:pb-4">
        <Logo width={156} />
        <div className="flex items-center gap-1 md:hidden">
          <NotificationBell compact />
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label="Toggle navigation"
            aria-expanded={open}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border bg-card focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="text-lg leading-none">{open ? "✕" : "☰"}</span>
          </button>
        </div>
      </div>

      <nav aria-label="Main" className={`${open ? "flex" : "hidden"} flex-1 flex-col gap-1 md:flex`}>
        <div ref={navRef} className="s23-nav relative flex flex-col gap-1">
          <div
            ref={pillRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-inv"
            style={{ clipPath: "inset(0 0 100% 0 round 99px)" }}
          />
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const count = item.href === "/tasks" ? stats?.openTasks : null;
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false} // usePrefetchOnIntent does it
                data-k={item.href}
                data-active={key === item.href}
                onClick={(e) => onNavClick(e, item.href)}
                aria-current={isActive(pathname, item.href) ? "page" : undefined}
                className="s23-nav-item relative z-[1] flex min-h-11 w-full items-center gap-3 rounded-full px-4 py-2.5 text-[13.5px] text-muted2 transition-colors hover:bg-border focus:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[active=true]:hover:bg-transparent"
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                {item.href === "/employees" ? "Employees" : item.label}
                {count ? (
                  <span className="ml-auto rounded-full bg-brand px-2 py-0.5 text-[12.5px] font-semibold leading-tight text-white">
                    <span className="sr-only">, </span>
                    {count}
                    <span className="sr-only"> open</span>
                  </span>
                ) : null}
                <NavPending pending={target?.href === item.href && target.from === pathname} />
              </Link>
            );
          })}
        </div>

        {/* Chat card: a way into Chat from every page. */}
        <Link
          href="/chat"
          prefetch={false}
          onClick={(e) => onNavClick(e, "/chat")}
          aria-label="Open chat"
          className="mt-auto flex flex-col gap-2.5 rounded-[22px] bg-soft px-3 pb-2.5 pt-3.5 text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center gap-2 text-[15px] font-semibold">
            <ChatIcon className="h-[15px] w-[15px]" />
            Chat
            {chats.length > 0 && <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[12.5px] text-white">
                {chats.length}
              </span>}
          </span>
          <span className="-mt-1.5 text-[12.5px] text-muted-foreground">
            {chats.length ? `${chats.length} unread` : recent.length ? "Recent messages" : "Direct messages and team groups"}
          </span>
          {recent.map((c) =>
            c.mine ? (
              <span key={c.id} title={`You to ${c.name}`} className="flex justify-end">
                <span className="line-clamp-2 min-w-0 break-words rounded-[12px_12px_4px_12px] bg-brand px-2.5 py-[7px] text-[12.5px] leading-[1.35] text-white">
                  {previewText(c.text)}
                </span>
              </span>
            ) : (
              <span key={c.id} title={c.name} className="flex items-end gap-1.5">
                <Avatar
                  name={c.name}
                  path={c.avatar}
                  className="size-7 shrink-0 rounded-full"
                  fallbackClassName="bg-inv text-xs font-bold text-on-inv"
                />
                <span className="line-clamp-2 min-w-0 break-words rounded-[12px_12px_12px_4px] bg-card px-2.5 py-[7px] text-[12.5px] leading-[1.35]">
                  {previewText(c.text)}
                </span>
              </span>
            ),
          )}
          <span className="flex items-center gap-1.5 rounded-full bg-card py-1 pl-3 pr-1 text-sm text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">Message…</span>
            <span className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-full bg-inv text-on-inv">
              <SendIcon className="h-3.5 w-3.5" />
            </span>
          </span>
        </Link>

        <div className="flex flex-col gap-0.5 pt-2.5">
          <Link
            href="/profile"
            prefetch={false}
            onClick={(e) => onNavClick(e, "/profile")}
            aria-current={profileActive ? "page" : undefined}
            className={`flex items-center gap-3 rounded-full px-4 py-2.5 text-left transition-colors hover:bg-border focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              profileActive ? "bg-soft" : ""
            }`}
          >
            <Avatar
              name={profile.full_name || profile.email}
              path={profile.avatar_path}
              className="h-[26px] w-[26px] rounded-full"
              fallbackClassName="bg-brand text-[12.5px] font-bold text-white"
            />
            <span className="flex min-w-0 flex-col leading-[1.2]">
              <span className="truncate text-[15px] font-semibold">{profile.full_name || profile.email}</span>
              <span className="truncate text-xs capitalize text-muted-foreground">
                {profile.role === "team_lead" ? "team lead" : profile.role}
              </span>
            </span>
          </Link>

          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-left text-[15px] text-muted2 transition-colors hover:bg-border focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LogoutIcon className="h-[18px] w-[18px]" />
              Log out
            </button>
          </form>
        </div>
      </nav>
    </aside>
  );
}
