import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { loadReportPeople, loadTeamReports, reportScope } from "../lib/report-scope.ts";

const TODAY = "2026-12-23", OLD = "2026-12-01";
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const read = (f) => readFileSync(new URL(`../supabase/${f}.sql`, import.meta.url), "utf8");
const pick = (file, start) => {
  const text = read(file), from = text.indexOf(start), end = start.includes("function") ? "$$;" : ";";
  assert.ok(from >= 0, `${start} in ${file}`);
  return text.slice(from, text.indexOf(end, from) + end.length);
};
const fn = (file, name) => pick(file, `create or replace function public.${name}()`);

// name: [number, role, departments, days reported, left the company]
const PEOPLE = {
  owner: [1, "admin", ["design"], [OLD]],
  hrRole: [2, "hr_management", [], []],
  hrMember: [3, "employee", ["hr-management"], [TODAY]],
  lead0: [4, "team_lead", [], [OLD]],
  lead1: [5, "team_lead", ["design"], []],
  lead2: [6, "team_lead", ["design", "video"], []],
  both: [7, "employee", ["design", "video"], [TODAY]],
  designer: [8, "employee", ["design"], [TODAY]],
  editor: [9, "employee", ["video"], []],
  outsider: [10, "employee", ["sales"], [TODAY]],
  left: [11, "employee", ["design"], [TODAY, OLD], true],
  leftLead: [12, "team_lead", ["design"], [], true],
};
const DEPTS = { "hr-management": uuid(101), design: uuid(102), video: uuid(103), sales: uuid(104) };
const id = (who) => uuid(PEOPLE[who][0]);
const access = (who) => {
  const [, role, depts] = PEOPLE[who], canManageUsers = ["admin", "hr_management"].includes(role) || depts.includes("hr-management");
  return { canManageUsers, isTeamLead: role === "team_lead", departmentIds: depts.map((d) => DEPTS[d]),
    profile: { id: id(who), full_name: who, email: `${who}@example.test` } };
};

const pg = new PGlite();
before(async () => {
  await pg.exec(`
    create role authenticated;
    create schema auth; grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid')::uuid $$;
    create table profiles(id uuid primary key, role text, full_name text, email text, avatar_path text, deactivated_at timestamptz);
    create table departments(id uuid primary key, slug text);
    create table profile_departments(profile_id uuid, department_id uuid, primary key(profile_id, department_id));
    create table eod_reports(id uuid primary key default gen_random_uuid(), employee_id uuid, report_date date);
    grant select on all tables in schema public to authenticated;
    ${pick("schema", "create or replace function public.is_admin()")}
    ${fn("migrations/0018_task_colors_and_hr_role", "is_hr_management")}
    ${fn("migrations/0002_departments_and_billing", "can_manage_users")}
    ${fn("migrations/0014_team_lead_and_eod", "is_team_lead")}
    alter table eod_reports enable row level security;
    ${pick("migrations/0016_counts_visibility_and_done_lock", "create policy eod_select")}
    ${pick("migrations/0031_performance_and_retention", "alter policy eod_select")}
  `);
  for (const [slug, d] of Object.entries(DEPTS)) await pg.query("insert into departments values($1, $2)", [d, slug]);
  for (const [name, [n, role, depts, days, left]] of Object.entries(PEOPLE)) {
    await pg.query("insert into profiles values($1, $2, $3, $4, null, $5)", [uuid(n), role, name, `${name}@example.test`, left ? OLD : null]);
    for (const d of depts) await pg.query("insert into profile_departments values($1, $2)", [uuid(n), DEPTS[d]]);
    for (const day of days) await pg.query("insert into eod_reports(employee_id, report_date) values($1, $2)", [uuid(n), day]);
  }
});
after(() => pg.close());

const asUser = (who, sql, args) => pg.transaction(async (tx) => {
  await tx.exec(`set local role authenticated; set local test.uid = '${id(who)}'`);
  return (await tx.query(sql, args)).rows;
});

/** The real client. Its one profiles request is answered under the caller's RLS. */
const client = (who, requests = []) => createClient("http://db.test", "key", {
  auth: { persistSession: false },
  global: { fetch: async (input) => {
    const q = new URL(input).searchParams, select = q.get("select");
    requests.push(decodeURIComponent(input));
    const inDepts = q.get("profile_departments.department_id")?.match(/^in\.\((.*)\)$/)[1].split(",") ?? null;
    assert.equal(select.includes("profile_departments!inner("), Boolean(inDepts));
    const rows = await asUser(who, `
      select p.*, coalesce((select json_agg(json_build_object('department_id', m.department_id)) from profile_departments m
          where m.profile_id = p.id and ($1::uuid[] is null or m.department_id = any($1))), '[]') profile_departments,
        coalesce((select json_agg(json_build_object('report_date', e.report_date)) from eod_reports e
          where e.employee_id = p.id and e.report_date = $2), '[]') eod_reports
      from profiles p
      where ($1::uuid[] is null or exists (select from profile_departments m where m.profile_id = p.id and m.department_id = any($1)))
        and ($3 or p.deactivated_at is null) and ($4 or p.role <> 'admin') order by full_name`,
      [inDepts, q.get("eod_reports.report_date")?.slice(3) ?? null, q.get("deactivated_at") !== "is.null", q.get("role") !== "neq.admin"]);
    return Response.json(rows);
  } },
});
const team = async (who) => {
  const t = await loadTeamReports(client(who), access(who), TODAY);
  return t && { sent: t.people.filter((p) => p.filed).map((p) => p.name), waiting: t.people.filter((p) => !p.filed).map((p) => p.name), filed: t.filed, total: t.total };
};

test("each role counts reports against the people it may read, and nobody else", async () => {
  assert.equal(await team("designer"), null);
  assert.deepEqual(await team("lead0"), { sent: [], waiting: [], filed: 0, total: 0 });
  assert.deepEqual(await team("lead1"), { sent: ["both", "designer"], waiting: ["lead1", "lead2"], filed: 2, total: 4 });
  assert.deepEqual(await team("lead2"), { sent: ["both", "designer"], waiting: ["editor", "lead1", "lead2"], filed: 2, total: 5 });
  const everyone = { sent: ["both", "designer", "hrMember", "outsider"], waiting: ["editor", "hrRole", "lead0", "lead1", "lead2"], filed: 4, total: 9 };
  for (const who of ["owner", "hrRole", "hrMember"]) assert.deepEqual(await team(who), everyone, who);
});

test("other departments' people never reach a lead's panel or report history", async () => {
  for (const who of ["lead0", "lead1", "lead2"]) {
    const sent = JSON.stringify([await loadTeamReports(client(who), access(who), TODAY), await loadReportPeople(client(who), access(who))]);
    for (const other of ["outsider", "hrRole", "hrMember", ...(who === "lead1" ? ["editor"] : [])]) {
      assert.ok(!sent.includes(id(other)) && !sent.includes(other), `${who} got ${other}`);
    }
    assert.ok(!sent.includes(DEPTS.sales) && !sent.includes("@example.test"));
    if (who === "lead1") assert.ok(!sent.includes(DEPTS.video)); // not even a colleague's second department
  }
});

test("one request at most; none without departments or for an employee", async () => {
  for (const [who, n] of [["designer", 0], ["lead0", 0], ["lead2", 1], ["owner", 1]]) {
    const requests = [];
    await loadTeamReports(client(who, requests), access(who), TODAY);
    assert.equal(requests.length, n, who);
  }
});

test("a failed read is unavailable, never 0", async () => {
  const down = createClient("http://db.test", "key", { auth: { persistSession: false },
    global: { fetch: async () => Response.json({ message: "down" }, { status: 400 }) } });
  assert.equal(await loadTeamReports(down, access("lead1"), TODAY), "unavailable");
  assert.equal(await loadReportPeople(down, access("owner")), "unavailable");
});

test("every report the database returns has a name, including owners and people who left", async () => {
  for (const who of ["owner", "hrRole", "hrMember", "lead0", "lead1", "lead2"]) {
    const people = new Map((await loadReportPeople(client(who), access(who))).map((p) => [p.id, p]));
    for (const r of await asUser(who, "select employee_id from eod_reports")) assert.ok(people.has(r.employee_id), who);
    const current = [...people.values()].filter((p) => p.current).map((p) => p.id).sort();
    assert.deepEqual(current, (await loadTeamReports(client(who), access(who), TODAY)).people.map((p) => p.id).sort(), who);
  }
  const names = (await loadReportPeople(client("hrRole"), access("hrRole"))).filter((p) => !p.current).map((p) => p.name);
  assert.deepEqual(names, ["left (former)", "leftLead (former)", "owner"]);
});

test("eod_select: own reports, a lead's departments, everything for managers", async () => {
  const authors = async (who) => [...new Set((await asUser(who, "select employee_id from eod_reports")).map((r) => r.employee_id))].sort();
  const ids = (...who) => who.map(id).sort();
  assert.deepEqual(await authors("designer"), ids("designer"));
  assert.deepEqual(await authors("editor"), []);
  assert.deepEqual(await authors("lead0"), ids("lead0"));
  assert.deepEqual(await authors("lead1"), ids("owner", "both", "designer", "left"));
  assert.deepEqual(await authors("lead2"), ids("owner", "both", "designer", "left"));
  const all = ids("owner", "hrMember", "lead0", "both", "designer", "outsider", "left");
  for (const who of ["owner", "hrRole", "hrMember"]) assert.deepEqual(await authors(who), all, who);
  assert.equal(reportScope(access("designer")), null);
});
