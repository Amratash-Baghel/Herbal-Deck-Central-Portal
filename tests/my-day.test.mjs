import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const load = (file, require) => {
  const loaded = { exports: {} };
  const js = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("module", "exports", "require", js)(loaded, loaded.exports, require);
  return loaded.exports;
};
const time = load("../lib/time.ts");
const { dayHeadline, dayProgress, loadMyTasks } = load("../lib/my-day.ts", () => time);
const c = (open, done, late, running = 0) => ({ open, done, late, running });

test("the summary sentence uses real counts and correct grammar", () => {
  assert.equal(dayHeadline(c(6, 4, 2)), "You finished 4 tasks today. 6 are open, including 2 overdue.");
  assert.equal(dayHeadline(c(1, 1, 0)), "You finished 1 task today. 1 is open.");
  assert.equal(dayHeadline(c(1, 0, 1)), "Nothing finished yet today. 1 task is open and overdue.");
  assert.equal(dayHeadline(c(3, 0, 3)), "Nothing finished yet today. 3 tasks are open, all overdue.");
  assert.equal(dayHeadline(c(0, 2, 0)), "You finished 2 tasks today. Nothing left open.");
  assert.equal(dayHeadline(c(0, 0, 0)), "Nothing on your list yet. Add a task to get started.");
});

test("a total that could not be read is left out, not shown as zero", () => {
  assert.equal(dayHeadline(c(null, null, null)), "Your task numbers couldn’t be loaded.");
  assert.equal(dayHeadline(c(5, null, null)), "5 tasks are open.");
  assert.equal(dayHeadline(c(null, 2, 1)), "You finished 2 tasks today.");
  assert.equal(dayProgress(c(null, 2, 0)), null);
  assert.equal(dayProgress(c(0, 0, 0)), null);
  assert.deepEqual(dayProgress(c(6, 4, 2)), { done: 4, total: 10, pct: 40 });
});

test("the loader asks only for this person's tasks, bounded, and reports failures as null", async () => {
  const asked = [];
  const db = { from: () => {
    const q = { eq: {}, limit: null, head: false };
    asked.push(q);
    const chain = new Proxy({}, { get: (_, k) => k === "then"
      ? (ok) => ok(q.eq.status === "in_progress" ? { count: null, data: null, error: {} } : { count: 0, data: [], error: null })
      : (...a) => { if (k === "eq") q.eq[a[0]] = a[1]; if (k === "limit") q.limit = a[0]; if (k === "select") q.head = a[1]?.head; return chain; } });
    return chain;
  } };
  const r = await loadMyTasks(db, "me", "2026-12-23");
  assert.ok(asked.every((q) => q.eq.assigned_to === "me" && q.eq.archived === false && (q.head || q.limit === 5)));
  assert.deepEqual(r.counts, { open: 0, running: null, done: 0, late: 0 });
});
