// Disposable loopback PostgreSQL cluster only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fixture, today } from "../tests/eod-fixture.mjs";

const root = resolve(process.argv[2]);
const { Client } = createRequire(resolve(root, "package.json"))("pg");
const connections = [];
async function connect() {
  const client = new Client({
    host: "127.0.0.1", port: 56439, user: "hdtest", database: "postgres",
    password: readFileSync(resolve(root, "seed"), "utf8").trim(),
    connectionTimeoutMillis: 10000, statement_timeout: 10000,
  });
  connections.push(client);
  await client.connect();
  return client;
}
try {
  const control = await connect();
  const info = await control.query("show data_directory");
  assert.equal(resolve(info.rows[0].data_directory).toLowerCase(), resolve(root,"data").toLowerCase());
  await control.query(fixture(120));
  const clients = await Promise.all(Array.from({length:120}, async (_,i) => {
    const db = await connect();
    await db.query("set role authenticated");
    await db.query("select set_config('test.uid', md5($1::text), false)", [String(i+1)]);
    return db;
  }));
  for (const round of ["initial", "retry", "edit"]) {
    const started = performance.now();
    const requests = clients.map(async (db,i) => {
      const result = await db.query(`select save_my_eod_v1($1,${today}) as saved`, [
        (round === "edit" ? "edited-" : "report-") + (i+1),
      ]);
      assert.equal(result.rows[0].saved, true);
      return performance.now() - started;
    });
    const finalizer = control.query(`select finalize_incomplete_attendance(${today})`);
    const durations = (await Promise.all(requests)).sort((a,b)=>a-b);
    await finalizer;
    const counts = (await control.query(`select
      (select count(*)::int from eod_reports where auto_summary->>'pending' = '1'
        and employee_id = md5(split_part(manual_note,'-',2))::uuid) as reports,
      (select count(*)::int from activity_logs where not incomplete and eod_submitted_at is not null) as complete,
      (select count(*)::int from notifications) as alerts`)).rows[0];
    assert.deepEqual(counts, { reports:120, complete:120, alerts:round === "edit" ? 480 : 240 });
    console.log(round, counts, "p50/p95/max ms", [59,113,119].map(i=>Math.round(durations[i])));
  }
} finally {
  await Promise.allSettled(connections.map(c=>c.end()));
}
