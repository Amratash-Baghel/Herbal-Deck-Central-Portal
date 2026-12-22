import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { chunks, containsAny, fetchAll, pageNumber } from "../lib/query.ts";
import { pendingChanges } from "../lib/task-moves.ts";
import { mergeNotifications } from "../lib/notification-merge.ts";
import { coalescer, summarize, version } from "../components/chat/chat-model.ts";

const sql = (name) => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
const at = (s) => `2026-12-22T10:00:0${s}Z`;

test("one fixed background: no seasonal look, no rotation, saved seasonal choices are ignored", async () => {
  const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
  const [css, layout, auth] = await Promise.all(["app/globals.css", "app/layout.tsx", "components/auth-shell.tsx"].map(read));
  const scenes = [...(css + layout + auth).matchAll(/scenes\/([\w-]+)\.jpg/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(scenes)].sort(), ["dunes-dark", "dunes-light", "dunes-sharp"]);
  assert.doesNotMatch(css + layout + auth, /season|xmas|winter|scene-cycler/i);
});

test("reads continue past the API row limit and never pass off a partial list", async () => {
  const rows = Array.from({ length: 2300 }, (_, i) => i);
  const read = async (from, to) => ({ data: rows.slice(from, to + 1), error: null });
  assert.deepEqual((await fetchAll(read)).data, rows);
  const failing = async (from, to) => (from ? { data: null, error: { message: "x" } } : read(from, to));
  assert.equal((await fetchAll(failing)).data, null);
  assert.deepEqual(chunks([1, 2, 3], 2), [[1, 2], [3]]);
});

test("a search is only ever a value in the filter, and odd pages mean page 1", () => {
  assert.equal(containsAny(["a", "b"], "x"), 'a.ilike."%x%",b.ilike."%x%"');
  assert.equal(containsAny(["a"], '50%",id.eq.1'), 'a.ilike."%50\\\\%\\",id.eq.1%"');
  assert.deepEqual(["3", "0", "-1", "1.5", "x", undefined].map(pageNumber), [3, 1, 1, 1, 1, 1]);
});

test("a delayed answer can't overwrite a newer move, and a failure returns to what was saved", () => {
  const task = (status, s) => ({ id: "t", status, updated_at: at(s) });
  const c = pendingChanges();
  const first = c.begin(task("todo", 0)), second = c.begin(task("doing", 0));
  assert.equal(c.settle("t", first, task("doing", 1)), null);
  assert.equal(c.settle("t", second, task("done", 2)).status, "done");
  const a = c.begin(task("todo", 0)), b = c.begin(task("doing", 0));
  assert.equal(c.settle("t", a, task("doing", 1)), null);
  assert.equal(c.settle("t", b, null).status, "doing"); // second failed: first was saved
  const d = c.begin(task("todo", 0));
  assert.equal(c.receive(task("done", 5)), false); // someone else, meanwhile
  assert.equal(c.settle("t", d, null).status, "done");
  assert.equal(c.receive(task("todo", 6)), true);
});

test("refreshes of one conversation share a run; another conversation starts at once", async () => {
  const run = coalescer(), started = [];
  let release;
  const slow = (key) => () => { started.push(key); return new Promise((r) => { release = r; }); };
  const quick = (key) => async () => void started.push(key);
  const a = run("A", slow("A"));
  const followers = [run("A", quick("A2")), run("A", quick("A3"))];
  release();
  await Promise.all([a, ...followers]);
  assert.deepEqual(started, ["A", "A2"]);
  void run("A", slow("A4"));
  const dropped = run("A", quick("A5"));
  await run("B", quick("B"));
  release();
  await dropped;
  assert.deepEqual(started, ["A", "A2", "A4", "B"]);
});

test("late notification lists keep live rows and reads; chat rows are scoped to the member", () => {
  const n = (id, s, read_at = null) => ({ id, created_at: at(s), read_at });
  const merged = mergeNotifications([n("a", 3), n("b", 1, at(4))], [n("b", 1), n("a", 3, at(5)), n("c", 2)]);
  assert.deepEqual(merged.map((x) => [x.id, Boolean(x.read_at)]), [["a", true], ["c", false], ["b", true]]);
  const row = (id, s) => ({ id, type: "dm", name: null, last_message_at: at(s), last_message_preview: "" });
  const list = summarize([row("x", 1), row("y", 2), row("z", 3)],
    [["x", "me"], ["y", "me"], ["y", "you"], ["z", "you"]].map(([conversation_id, profile_id]) => ({ conversation_id, profile_id, is_admin: false })),
    [{ conversation_id: "y", unread: 2 }], "me");
  assert.deepEqual(list.map((c) => [c.id, c.unread]), [["y", 2], ["x", 0]]);
  assert.ok(version({ created_at: at(1), edited_at: at(3) }) > version({ created_at: at(1), deleted_at: at(2) }));
});

test("migration 0035: one direct chat per pair, alerts once per person, totals follow RLS", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const [A, B, C, GONE] = [1, 2, 3, 4].map(id);
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    grant usage on schema auth, public to authenticated;
    create table profiles(id uuid primary key, deactivated_at timestamptz);
    create publication supabase_realtime;
    insert into profiles select unnest(array['${A}','${B}','${C}','${GONE}']::uuid[]); update profiles set deactivated_at=now() where id='${GONE}';
    create table invoices(department_id uuid, created_by uuid, status text, amount numeric(14,2));
    alter table invoices enable row level security;
    create policy own on invoices to authenticated using (created_by = auth.uid());
    insert into invoices values ('${A}','${A}','pending',10.50),('${A}','${A}','pending',2),('${A}','${B}','pending',99);
  `);
  await db.exec(await sql("0005_chat_and_notifications"));
  await db.exec("grant select on all tables in schema public to authenticated");
  await db.exec(await sql("0035_portal_hardening"));
  await db.exec(await sql("0035_portal_hardening")); // safe to run twice
  const as = (uid, q, params = []) => db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('test.uid',$1,true)", [uid]);
    return (await tx.query(q, params)).rows;
  });
  const dm = async (me, other) => (await as(me, "select start_dm($1) as id", [other]))[0].id;

  // PGlite queues these on one connection; real lock contention needs PostgreSQL.
  const ids = await Promise.all([dm(A, B), dm(B, A), dm(A, B), dm(B, A)]);
  assert.equal(new Set(ids).size, 1);
  assert.notEqual(await dm(A, C), ids[0]);
  const members = await db.query("select profile_id from conversation_participants where conversation_id=$1 order by 1", [ids[0]]);
  assert.deepEqual(members.rows.map((r) => r.profile_id), [A, B]);
  await assert.rejects(dm(A, A), { code: "22023" });
  await assert.rejects(dm(A, GONE), { code: "42501" });
  await assert.rejects(dm(GONE, A), { code: "42501" });
  await assert.rejects(dm("", A));

  const alert = (who, key) => db.query(
    `insert into notifications(recipient_id,type,title,body,dedupe_key) values ($1,'task_overdue','t','b',$2)
     on conflict (recipient_id,dedupe_key) do nothing`, [who, key]);
  for (const [who, key] of [[A, "k"], [A, "k"], [B, "k"], [A, "k2"], [A, null], [A, null]]) await alert(who, key);
  assert.equal((await db.query("select count(*)::int n from notifications")).rows[0].n, 5);

  assert.deepEqual(await as(A, "select status, invoices::int n, amount::float amount from invoice_totals()"), [{ status: "pending", n: 2, amount: 12.5 }]);
});
