import test from "node:test";
import assert from "node:assert/strict";
import { fixture, today } from "./eod-fixture.mjs";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { validEodNote, writeEod } from "../lib/eod.ts";

const client = (fetch) => createClient("https://example.invalid", "local-test", {
  global: { fetch }, auth: { persistSession: false, autoRefreshToken: false },
});
const date = "2026-12-21";
const summary = { created: 1, completed: 1, in_progress: 1, pending: 2 };

test("invalid input, failed counts and ambiguous RPCs cannot trigger a fallback write", async () => {
  for (const note of [null, {}, "x".repeat(10001), "a\0b"]) assert.equal(validEodNote(note), false);
  assert.ok(validEodNote("x".repeat(10000)));
  for (const failure of ["tasks", "eod_summary", "save_my_eod_v1"]) {
    const calls = [];
    const db = client(async url => {
      const name = new URL(url).pathname.split("/").pop();
      calls.push(name);
      if (name === failure) return Response.json({ message: "unavailable" }, { status: 400 });
      if (name === "tasks") return new Response(null, { headers: { "content-range": "0-0/1" } });
      return Response.json(summary);
    });
    assert.equal(await writeEod(db, "user", date, "", failure === "save_my_eod_v1"), false);
    assert.ok(!calls.includes("eod_reports"));
    if (failure === "save_my_eod_v1") assert.equal(calls.length, 1);
  }
});

test("90 concurrent application saves preserve distinct notes with one RPC per employee", async () => {
  const notes = new Set();
  let calls = 0;
  const db = client(async (url, init) => {
    calls++;
    assert.equal(new URL(url).pathname, "/rest/v1/rpc/save_my_eod_v1");
    const body = JSON.parse(init.body);
    assert.equal(body.expected_date, date);
    notes.add(body.note);
    await new Promise(resolve => setImmediate(resolve));
    return Response.json(true);
  });
  const results = await Promise.all(Array.from({ length: 90 }, (_, i) =>
    writeEod(db, String(i), date, " report " + i + " ", true)));
  assert.ok(results.every(Boolean));
  assert.equal(notes.size, 90);
  assert.equal(calls, 90);
});

test("synthetic database burst with finalizer, attendance, retries and management alerts", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(fixture());
  // PGlite queues transactions on one connection. No real network or parallel sessions.
  function submit(i, note = "report") {
    return db.transaction(async tx => {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('test.uid', md5($1::text), true)", [String(i)]);
      await tx.query(`select save_my_eod_v1($1, ${today})`, [note]);
    });
  }
  const submitGroup = start => Promise.all(Array.from({length:45}, (_,i) => submit(start+i)));
  await db.exec("update profiles set deactivated_at=now() where id=md5('1')::uuid");
  await assert.rejects(submit(1), { code: "42501" });
  await db.exec("update profiles set deactivated_at=null where id=md5('1')::uuid");
  await submitGroup(1);
  const result = await db.query(`select finalize_incomplete_attendance(${today}) as flagged`);
  assert.equal(result.rows[0].flagged,45);
  await submitGroup(46);
  await submit(1);
  await submit(1,"edited");
  await assert.rejects(submit(1,"x".repeat(10001)), { code: "22001" });
  await db.transaction(async tx => {
    await tx.exec("set local role authenticated; select set_config('test.uid',md5('1'),true)");
    const visible = await tx.query("select count(*)::int as n from eod_reports");
    assert.equal(visible.rows[0].n, 1);
  });
  const check = await db.query(`select
    (select count(*)::int from eod_reports where auto_summary->>'pending'='1') as reports,
    (select count(*)::int from activity_logs where not incomplete and eod_submitted_at is not null) as complete,
    (select count(*)::int from notifications) as alerts`);
  assert.deepEqual(check.rows[0], { reports:90, complete:90, alerts:182 });
});
