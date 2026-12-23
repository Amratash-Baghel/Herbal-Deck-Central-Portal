// Builds the disposable test databases: schema.sql plus every migration, on
// stubs of the Supabase schemas, with synthetic people only. Loopback only.
//   node scripts/stage/setup.mjs <folder with node_modules/pg> [port]
// Makes `portal33` (up to 0033) and `portal35` (all).
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const { Client } = createRequire(resolve(process.argv[2], "package.json"))("pg");
const port = Number(process.argv[3] ?? 56451);
const open = async (database) => {
  const c = new Client({ host: "127.0.0.1", port, user: "hdtest", database });
  await c.connect();
  return c;
};
const root = new URL("../../supabase/", import.meta.url);

const STUBS = `
  do $$ declare r text; begin
    foreach r in array array['anon','authenticated','service_role bypassrls','postgres superuser'] loop
      if not exists (select from pg_roles where rolname = split_part(r, ' ', 1)) then execute 'create role ' || r; end if;
    end loop;
  end $$;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create schema auth; create schema storage; create schema cron; create schema realtime;
  grant usage on schema auth, storage to anon, authenticated, service_role;
  create table auth.users(id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.role() returns text language sql stable as $$ select current_setting('role', true) $$;
  create table storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now());
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  create table cron.job_run_details(end_time timestamptz);
  create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
  create publication supabase_realtime;
`;

// 1 owner, 1 HR, 8 leads, 120 employees and 1 leaver. Ids are derived from the number.
const SEED = `
  insert into auth.users(id, email, raw_user_meta_data)
    select md5('u' || i)::uuid, 'user' || i || '@example.test', jsonb_build_object('full_name', 'Test Person ' || i)
    from generate_series(1, 131) i;
  update profiles p set full_name = u.raw_user_meta_data ->> 'full_name', deactivated_at = null from auth.users u where u.id = p.id;
  update profiles set role = 'admin' where email = 'user1@example.test';
  update profiles set role = 'hr_management' where email = 'user2@example.test';
  update profiles set role = 'team_lead' where id in (select md5('u' || i)::uuid from generate_series(3, 10) i);
  update profiles set deactivated_at = now() where email = 'user131@example.test';
  with d as (select id, row_number() over (order by name) - 1 as n, count(*) over () as c from departments)
  insert into profile_departments(profile_id, department_id)
    select md5('u' || i)::uuid, d.id from generate_series(3, 131) i join d on d.n = i % d.c on conflict do nothing;

  alter table tasks disable trigger user;
  insert into tasks(title, status, created_by, assigned_to, department_id, deadline, archived, created_at, completed_at)
    select 'Task ' || n || ' of person ' || i, (array['todo','todo','in_progress','done'])[1 + n % 4]::task_status, p, p,
      (select department_id from profile_departments where profile_id = p limit 1),
      case n % 4 when 0 then null when 1 then current_date + 1 when 2 then current_date - 2 end,
      n > 24, now() - n * interval '7 hours', case when n % 4 = 3 then now() - n * interval '5 hours' end
    from (select i, md5('u' || i)::uuid p from generate_series(3, 130) i) x, generate_series(1, 60) n;
  alter table tasks enable trigger user;

  insert into invoices(invoice_number, created_by, department_id, vendor_name, amount, status, reason, created_at)
    select 'INV-' || n, p, (select department_id from profile_departments where profile_id = p limit 1),
      'Vendor ' || (n % 40), 100 + n, (array['pending','cleared','rejected'])[1 + n % 3]::invoice_status, 'Reason ' || n, now() - n * interval '1 hour'
    from (select n, md5('u' || (3 + n % 120))::uuid p from generate_series(1, 1300) n) x;

  insert into conversations(id, type, name, created_by) values (md5('c0')::uuid, 'group', 'Everyone', md5('u1')::uuid), (md5('c1')::uuid, 'group', 'Studio floor', md5('u1')::uuid);
  insert into conversation_participants(conversation_id, profile_id, is_admin)
    select c, md5('u' || i)::uuid, i = 1 from generate_series(1, 130) i, (values (md5('c0')::uuid), (md5('c1')::uuid)) v(c);
  insert into conversations(id, type, created_by) select md5('dm' || i)::uuid, 'dm', md5('u' || i)::uuid from generate_series(11, 40) i;
  insert into conversation_participants(conversation_id, profile_id)
    select md5('dm' || i)::uuid, md5('u' || x)::uuid from generate_series(11, 40) i, lateral (values (i), (3)) v(x);
  alter table messages disable trigger user;
  insert into messages(conversation_id, sender_id, body, created_at)
    select md5('c0')::uuid, md5('u' || (1 + n % 120))::uuid, 'Update number ' || n || case when n % 7 = 0 then repeat(' with a longer note about today', 6) else '' end, now() - (601 - n) * interval '3 minutes' from generate_series(1, 600) n
    union all select md5('c1')::uuid, md5('u' || (1 + n % 60))::uuid, 'Floor note ' || n, now() - (121 - n) * interval '9 minutes' from generate_series(1, 120) n
    union all select md5('dm' || i)::uuid, md5('u' || case n % 2 when 0 then i else 3 end)::uuid, 'Hello ' || n, now() - (31 - n) * interval '11 minutes' from generate_series(11, 40) i, generate_series(1, 30) n;
  alter table messages enable trigger user;
  update conversations c set last_message_at = m.at, last_message_preview = m.body
    from (select distinct on (conversation_id) conversation_id, created_at at, left(body, 60) body from messages order by conversation_id, created_at desc) m where m.conversation_id = c.id;
  insert into activity_logs(employee_id, date, first_seen_at, last_seen_at)
    select md5('u' || i)::uuid, (now() at time zone 'Asia/Kolkata')::date, date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' + (560 + i) * interval '1 minute', now()
    from generate_series(3, 130) i on conflict do nothing;
  insert into notifications(recipient_id, type, title, body, link, created_at)
    select md5('u' || i)::uuid, 'task_assigned', 'New task assigned', 'Item ' || n, '/tasks', now() - n * interval '1 hour' from generate_series(1, 130) i, generate_series(1, 30) n;
  insert into calendar_events(event_type, title, event_date, event_time, created_by) select 'common', 'Studio review', (now() at time zone 'Asia/Kolkata')::date, '16:00', md5('u1')::uuid;

  -- Stand-in for Realtime: the API server listens and checks RLS per subscriber.
  create function public.stage_notify() returns trigger language plpgsql security definer as $$
  begin
    perform pg_notify('stage', json_build_object('table', tg_table_name, 'type', tg_op, 'row', case when tg_op = 'DELETE' then to_json(old) end,
      'key', case when tg_op <> 'DELETE' then new.ctid::text end)::text);
    return null;
  end $$;
  do $$ declare t text; begin
    for t in select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' loop
      execute format('create trigger zz_stage after insert or update or delete on %I for each row execute function stage_notify()', t);
    end loop;
  end $$;
`;

const admin = await open("postgres");
for (const [name, last] of [["portal33", 33], ["portal35", 99]]) {
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  const db = await open(name);
  await db.query(STUBS);
  const files = ["schema.sql", ...readdirSync(new URL("migrations/", root)).filter((f) => f.endsWith(".sql") && Number(f.slice(0, 4)) <= last).sort().map((f) => `migrations/${f}`)];
  for (const f of files) {
    const text = readFileSync(new URL(f, root), "utf8").replace(/create extension[^;]*pg_cron[^;]*;/gi, "");
    await db.query(text).catch((e) => { throw new Error(`${name} ${f}: ${e.message} (near ${text.slice(Math.max(0, e.position - 80), Number(e.position) + 40)})`); });
  }
  await db.query(SEED).catch((e) => { throw new Error(`seed: ${e.message} (near ${SEED.slice(Math.max(0, e.position - 80), Number(e.position) + 80)})`); });
  await db.query("analyze");
  console.log(name, (await db.query("select (select count(*) from profiles) people, (select count(*) from tasks) tasks, (select count(*) from invoices) invoices, (select count(*) from messages) messages")).rows[0]);
  await db.end();
}
await admin.end();
