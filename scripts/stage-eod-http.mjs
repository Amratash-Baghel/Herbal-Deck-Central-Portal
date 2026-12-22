// Local staging harness. The synthetic identity adapter and POST endpoint
// only exist in the disposable build and must never ship with the application.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { today } from "../tests/eod-fixture.mjs";

const root = resolve(process.argv[2]);
const { Client } = createRequire(resolve(root, "package.json"))("pg");
const db = new Client({
  host: "127.0.0.1",
  port: 56439,
  database: "postgres",
  user: "hdtest",
  password: readFileSync(resolve(root, "seed"), "utf8").trim(),
});
await db.connect();
try {
  assert.equal(
    resolve((await db.query("show data_directory")).rows[0].data_directory),
    resolve(root, "staging"),
  );
  for (const round of ["initial", "retry", "edited"]) {
    const start = performance.now();
    const pending = Array.from({ length: 120 }, async (_, index) => {
      const user = String(index + 1);
      const result = await fetch("http://127.0.0.1:56440/stage-save", {
        method: "POST",
        headers: { "x-stage-user": user },
        redirect: "error",
        body: (round === "edited" ? "edited-" : "report-") + user,
        signal: AbortSignal.timeout(15000),
      });
      assert.equal(result.status, 200);
      assert.equal((await result.json()).ok, true);
      return Math.round(performance.now() - start);
    });
    const job = db.query(`select finalize_incomplete_attendance(${today})`);
    const responses = await Promise.allSettled(pending);
    await job;
    const times = responses
      .filter((r) => r.status === "fulfilled")
      .map((r) => r.value)
      .sort((a, b) => a - b);
    const counts = (
      await db.query(`select
       (select count(*)::int from eod_reports where auto_summary->>'pending'='1'
        and employee_id=md5(split_part(manual_note,'-',2))::uuid) as reports,
       (select count(*)::int from activity_logs where not incomplete and eod_submitted_at is not null) as complete,
       (select count(*)::int from notifications) as alerts`)
    ).rows[0];
    console.log(
      round,
      times.length,
      "successful",
      counts,
      "p50/p95/max ms",
      times[59],
      times[113],
      times[119],
    );
    assert.equal(times.length, 120);
    assert.deepEqual(counts, {
      reports: 120,
      complete: 120,
      alerts: round === "edited" ? 480 : 240,
    });
  }
} finally {
  await db.end();
}
