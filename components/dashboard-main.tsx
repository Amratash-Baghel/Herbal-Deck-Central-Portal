"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useRouteMotion, zoomFor } from "@/lib/motion";

/**
 * The portal's <main>. Chat fills the viewport edge to edge, so on /chat it
 * also carries `chat-page-frame` (see components/chat/chat-base.css).
 *
 * This reads the pathname on the client because the dashboard layout is not
 * re-rendered on client-side navigation: deciding the class there (from the
 * request's x-pathname header) left it stale — /chat → /tasks kept the chat
 * frame (full width, chat padding) and /tasks → /chat missed it. usePathname()
 * gives the same answer during the server render and follows every navigation.
 *
 * Studio 23: it also owns the route-enter motion (useRouteMotion) and keeps the
 * frame's --s23-zoom in step with the window (the first value is set pre-paint
 * by the root layout script).
 */
export function DashboardMain({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const ref = useRef<HTMLElement>(null);
  useRouteMotion(ref, pathname);

  useEffect(() => {
    const fit = () => document.documentElement.style.setProperty("--s23-zoom", String(zoomFor(window.innerWidth)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  return (
    <main
      id="s23-main"
      ref={ref}
      className={`s23-main ${pathname === "/chat" ? "chat-page-frame" : ""} ${className}`}
    >
      {children}
    </main>
  );
}
