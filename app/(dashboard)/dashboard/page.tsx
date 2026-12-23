import { Suspense } from "react";
import { redirect } from "next/navigation";

import { MyOverview } from "@/components/dashboard/my-overview";
import { QuickAdd } from "@/components/dashboard/quick-add";
import { StudioOverview } from "@/components/dashboard/studio-overview";
import { PageHeader } from "@/components/page-header";
import { getUserAccess } from "@/lib/auth";
import { dateFormat, localDateISO } from "@/lib/time";

const TZ = "Asia/Kolkata";

/**
 * One design, two pages. Owners neither file an EOD nor clock in, so they get
 * the company's day (StudioOverview); everyone else gets their own (MyOverview),
 * which never loads the company's numbers.
 */
export default async function DashboardPage() {
  const access = await getUserAccess();
  if (!access) redirect("/login");

  const { profile, isAdmin } = access;
  const today = localDateISO();
  const firstName = (profile.full_name || profile.email).split(/[\s@._-]+/)[0];
  const name = firstName.charAt(0).toUpperCase() + firstName.slice(1);

  return (
    <>
      <Greeting name={name} mine={!isAdmin} />
      <div className="studio-actions">
        <QuickAdd
          compact
          invoice={isAdmin}
          me={{ id: profile.id, name: profile.full_name || profile.email, noteColor: profile.note_color }}
          canAssignOthers={access.canManageUsers || access.isTeamLead}
          teamOnly={!access.canManageUsers}
        />
      </div>
      {isAdmin ? (
        <Suspense fallback={<div className="h-64 animate-pulse rounded-3xl bg-card" aria-label="Loading studio overview" />}>
          <StudioOverview today={today} />
        </Suspense>
      ) : (
        <MyOverview access={access} today={today} />
      )}
    </>
  );
}

/** The same salutation on both dashboards: who you are, and what day it is by
 *  the clock where the office actually is rather than the browser's guess. */
function Greeting({ name, mine }: { name: string; mine: boolean }) {
  const now = new Date();
  const day = dateFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: TZ }).format(now);
  const hour =
    Number(dateFormat("en-GB", { hour: "numeric", hour12: false, timeZone: TZ }).format(now)) % 24;
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <PageHeader
      title={`${greeting}, ${name}`}
      description={mine ? day : "Here's how the studio's day is going"}
    />
  );
}
