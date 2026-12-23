import { Avatar } from "@/components/avatar";
import { ReportingIcon } from "@/components/icons";
import type { UserAccess } from "@/lib/auth";
import { time } from "@/lib/perf";
import { loadTeamReports } from "@/lib/report-scope";
import { createClient } from "@/lib/supabase/server";
import { Heading, Unavailable } from "./studio-parts";

const SHOWN = 12;

/** Who has sent today's report, for managers and team leads. Nothing for anyone else. */
export async function TeamReports({ access, today }: { access: UserAccess; today: string }) {
  const db = await createClient();
  const team = await time("dashboard:team", () => loadTeamReports(db, access, today));
  if (!team) return null;

  const known = team !== "unavailable";
  const faces = known ? [...team.people].sort((a, b) => Number(b.filed) - Number(a.filed)) : [];
  return (
    <section data-m="card" className="studio-people">
      <Heading
        title="Reports in"
        subtitle={known && team.total ? `${team.filed} of ${team.total} sent today` : "End-of-day reports"}
        href={`/reporting/eod?date=${today}`}
        icon={<ReportingIcon className="size-3.5" />}
      />
      {!known ? (
        <Unavailable />
      ) : !team.total ? (
        <small>{access.canManageUsers ? "No staff yet." : "No one in your departments yet."}</small>
      ) : (
        <>
          <span className="studio-track" style={{ width: "100%" }} aria-hidden="true">
            <span data-m="bar" style={{ width: `${(100 * team.filed) / team.total}%`, background: "var(--brand)" }} />
          </span>
          {!team.filed && <small>Nobody has sent theirs yet.</small>}
          <ul className="flex flex-wrap items-center gap-1.5">
            {faces.slice(0, SHOWN).map((p) => {
              const label = `${p.name}, ${p.filed ? "sent" : "not sent yet"}`;
              return (
                <li key={p.id}>
                  <span role="img" aria-label={label} title={label} className="block">
                    <Avatar
                      name={p.name}
                      path={p.avatarPath}
                      className={`size-[34px] rounded-full ${p.filed ? "" : "opacity-65 grayscale"}`}
                      fallbackClassName="bg-inv text-on-inv text-xs font-bold"
                    />
                  </span>
                </li>
              );
            })}
            {faces.length > SHOWN && <li className="px-1 text-xs tabular-nums">+{faces.length - SHOWN}</li>}
          </ul>
        </>
      )}
    </section>
  );
}
