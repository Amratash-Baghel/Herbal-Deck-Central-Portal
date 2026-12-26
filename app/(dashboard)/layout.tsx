import { Suspense } from "react";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { headers } from "next/headers";
import { getUserAccess } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/sidebar";
import { NotificationsProvider } from "@/components/notifications/notifications-provider";
import { NotificationToaster } from "@/components/notifications/notification-toaster";
import { DashboardMain } from "@/components/dashboard-main";
import { RouteSkeleton } from "@/components/route-skeleton";
import { ShellToolbar } from "@/components/shell-toolbar";
import { ShellStatsProvider } from "@/components/shell-stats";
import { loadShellStats, type ShellScope } from "@/lib/shell-stats";
import { localDateISO } from "@/lib/time";
import { time } from "@/lib/perf";
import type { Notification } from "@/lib/types";

/**
 * Layout for the authenticated portal. Every route in this group renders
 * inside the sidebar shell and is protected: getUserAccess() returns null when
 * there is no signed-in user, in which case we redirect to /login.
 *
 * The user's capabilities (e.g. whether they can manage staff) are resolved
 * here and passed to the sidebar so the navigation reflects their authority.
 * The whole shell is wrapped in NotificationsProvider, which seeds the bell
 * from the most recent notifications and keeps it live via Supabase Realtime.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const access = await time("layout:getUserAccess", () => getUserAccess());
  if (!access) redirect("/login");

  const supabase = await createClient();
  // Not awaited: the shell and the page don't wait for the bell. The rows stream
  // in and are merged with whatever has arrived live by then.
  const notifications = time("layout:notifications", () =>
    supabase
      .from("notifications")
      .select("id, recipient_id, type, title, body, link, data, read_at, created_at")
      .eq("recipient_id", access.profile.id)
      .order("created_at", { ascending: false })
      .limit(30),
  ).then(({ data }) => (data ?? []) as Notification[], () => []);

  // The Tasks badge, "In today" and the chat preview: streamed the same way.
  const scope: ShellScope = {
    me: access.profile.id,
    allTasks: access.isAdmin,
    attendance: access.canManageUsers ? "all" : access.isTeamLead ? access.departmentIds : null,
  };
  const stats = time("layout:shell", () => loadShellStats(supabase, scope, localDateISO())).catch(() => null);

  // Passive activity ("attendance") logging. Runs AFTER the response is sent
  // via after(), so it adds no latency to the page. record_activity() keys off
  // the session (auth.uid()), so a user can only ever stamp their own row.
  // Note: a layout is not re-rendered on client-side navigation, so this runs
  // on full page loads only — clicks between tabs are not recorded.
  const pathname = (await headers()).get("x-pathname") ?? "";
  after(async () => {
    try {
      await supabase.rpc("record_activity", { page: pathname });
    } catch {
      // Best-effort — attendance logging must never affect the request.
    }
  });

  return (
    <NotificationsProvider key={access.profile.id} userId={access.profile.id} initial={notifications}>
      <ShellStatsProvider scope={scope} initial={stats}>
      <div className="s23-page">
        {/* The Studio 23 glass frame: sidebar + page. It is scaled with the
            window by --s23-zoom (see DashboardMain). The page area is a grid
            so each page's title and the toolbar share a row (.s23-main). */}
        <div className="s23-frame s23-glass flex-col md:flex-row">
          <Sidebar
            profile={access.profile}
            canManageUsers={access.canManageUsers}
            canViewReports={access.canViewReports}
          />
          <DashboardMain className="flex-1 px-1.5 py-3">
            <ShellToolbar />
            {/* For a full page load only. Changing page keeps the old one on
                screen until the next is ready: React never brings back the
                placeholder of a boundary that has already been shown. */}
            <Suspense fallback={<RouteSkeleton />}>{children}</Suspense>
          </DashboardMain>
        </div>
        <NotificationToaster />
      </div>
      </ShellStatsProvider>
    </NotificationsProvider>
  );
}
