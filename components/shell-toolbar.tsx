"use client";

import { useSyncExternalStore } from "react";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { ThemeToggle } from "@/components/theme-toggle";
import { useShellStats } from "@/components/shell-stats";
import { ClockIcon, ReportingIcon, UsersIcon } from "@/components/icons";
import { TZ, WORK_END_MIN } from "@/lib/attendance";

/**
 * The header pills (Studio 23): notification bell, clock, theme switch and the
 * end-of-day countdown. Lives in the dashboard shell and sits on the same row as
 * each page's title (see `.s23-main` in globals.css). The clock follows the
 * company timezone and the EOD cut-off is the existing WORK_END_MIN (6:00 PM),
 * both from lib/attendance. "In today" shows only to people who may see
 * attendance (owners, HR, leads for their departments).
 */

// One shared 1s tick. The server snapshot is 0, so the first (hydrating) render
// matches the server and the real time appears right after.
function subscribe(cb: () => void) {
  const id = setInterval(cb, 1000);
  return () => clearInterval(id);
}
const tick = () => Math.floor(Date.now() / 1000);
const serverTick = () => 0;

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  day: "numeric",
  month: "short",
  weekday: "short",
});

function istNow(sec: number) {
  const p = Object.fromEntries(parts.formatToParts(new Date(sec * 1000)).map((x) => [x.type, x.value]));
  const h = Number(p.hour);
  const m = Number(p.minute);
  const s = Number(p.second);
  return {
    time: `${String(h % 12 || 12).padStart(2, "0")}:${p.minute}${h < 12 ? "AM" : "PM"}`,
    date: `${p.day} ${p.month}, ${p.weekday}`,
    sunday: p.weekday === "Sun",
    left: WORK_END_MIN * 60 - (h * 3600 + m * 60 + s),
  };
}

const pill = "flex h-[46px] items-center gap-2 rounded-full border bg-card text-foreground";
const disc = "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border";

function hms(total: number) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

export function ShellToolbar() {
  const sec = useSyncExternalStore(subscribe, tick, serverTick);
  const now = sec ? istNow(sec) : null;
  const { stats, attendance } = useShellStats();

  return (
    <div data-m="toolbar" className="s23-toolbar flex flex-wrap items-center gap-2 text-foreground">
      <div className="max-md:hidden">
        <NotificationBell />
      </div>

      <div className={`s23-clock ${pill} pl-[5px] pr-4`} suppressHydrationWarning>
        <span className={disc}>
          <ClockIcon className="h-4 w-4" />
        </span>
        <span className="flex flex-col leading-[1.15]">
          <span className="text-sm font-semibold tabular-nums">{now?.time ?? "--:--"}</span>
          <span className="text-xs text-muted-foreground">{now?.date ?? "\u00a0"}</span>
        </span>
      </div>

      {attendance && (
        <div className={`s23-today ${pill} pl-[5px] pr-4`}>
          <span className={disc}>
            <UsersIcon className="h-4 w-4" />
          </span>
          <span className="flex flex-col leading-[1.15]">
            <span className="text-sm font-semibold tabular-nums">
              {stats?.inToday ?? "–"} / {stats?.staff ?? "–"}
            </span>
            <span className="text-xs text-muted-foreground">In today</span>
          </span>
        </div>
      )}

      <ThemeToggle />

      {now && !now.sunday && (
        <div className={`${pill} px-[5px]`}>
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-white">
            <ReportingIcon className="h-3.5 w-3.5" />
          </span>
          <span className="flex flex-col leading-[1.15]">
            <span className="text-sm font-semibold">06:00PM</span>
            <span className="text-xs text-muted-foreground">EOD reports close</span>
          </span>
          <span className="inline-flex h-9 items-center rounded-full bg-soft px-3.5 text-sm font-semibold tabular-nums">
            {now.left > 0 ? `\u2212${hms(now.left)}` : "Closed"}
          </span>
        </div>
      )}
    </div>
  );
}
