import { readFileSync } from "node:fs";
const migration = name => readFileSync(new URL("../supabase/migrations/" + name + ".sql", import.meta.url), "utf8");

export const today = "(now() at time zone 'Asia/Kolkata')::date";
export function fixture(users = 90) {
  if (!Number.isSafeInteger(users) || users < 1 || users > 200) throw new Error("Invalid fixture size");
  const summarySql = migration("0020_started_count_fix").split("create or replace function public.eod_overview")[0];
  return (`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid')::uuid $$;
    create function public.can_manage_users() returns boolean language sql as $$ select false $$;
    create function public.is_team_lead() returns boolean language sql as $$ select false $$;
    create table profiles(id uuid primary key, role text, full_name text, email text, deactivated_at timestamptz);
    create table profile_departments(profile_id uuid, department_id uuid);
    create table departments(id uuid, slug text);
    create table notifications(recipient_id uuid, type text, title text, body text, link text, data jsonb);
    create table tasks(assigned_to uuid, created_by uuid, status text, archived boolean default false,
      deadline date, started_at timestamptz, completed_at timestamptz, created_at timestamptz default now());
    create table activity_logs(employee_id uuid, date date, first_seen_at timestamptz, last_seen_at timestamptz,
      eod_submitted_at timestamptz, actions_count int, incomplete boolean default false, primary key(employee_id,date));
    create table eod_reports(id uuid default gen_random_uuid(), employee_id uuid, report_date date,
      manual_note text, auto_summary jsonb default '{}', created_at timestamptz, updated_at timestamptz,
      unique(employee_id,report_date));
    alter table eod_reports enable row level security;
    create policy own on eod_reports to authenticated using(employee_id=auth.uid()) with check(employee_id=auth.uid());
    grant usage on schema auth to authenticated;
    grant select on profiles, tasks, eod_reports to authenticated;
    grant insert, update on eod_reports to authenticated;
    insert into profiles(id,role) select md5(i::text)::uuid, 'employee' from generate_series(1,${users}) i;
    insert into activity_logs(employee_id,date,last_seen_at) select id, ${today}, now() from profiles;
    insert into tasks(assigned_to,created_by,status,deadline)
      select id,id,'todo',d from profiles cross join (values(null::date),(${today})) x(d);
    insert into tasks(assigned_to,created_by,status,archived,created_at)
      select id,id,'done',true,now()-interval '10 days' from profiles cross join generate_series(1,500);
    create index on tasks(assigned_to);
    create index on tasks(created_by);
    analyze tasks;
    insert into profiles(id,role) values(gen_random_uuid(),'admin'),(gen_random_uuid(),'hr_management');
    ${summarySql}
    ${migration("0025_eod_note_edit_notify")}
    ${migration("0028_eod_skip_owners")}
    ${migration("0034_eod_atomic")}
    create trigger eod_reports_activity after insert or update on eod_reports
      for each row execute function public.eod_mark_activity();
  `);
}
