import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import * as eod from "../lib/eod.ts";
import * as time from "../lib/time.ts";

const require = createRequire(import.meta.url);

/** Run a real app module with its imports replaced by `modules`. */
function load(path, modules, env = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    },
  });
  const exports = {};
  const quiet = { ...console, error() {} };
  new Function("exports", "require", "process", "console", outputText)(
    exports, key => modules[key] ?? (key.startsWith("react") ? require(key) : {}), { env }, quiet);
  return exports;
}

/** One employee's stored report. Conditions are checked at write time, as Postgres does. */
function server({ note, dbCounts = false, admin = false } = {}) {
  const state = { row: null, writes: 0, readFails: false, loseReply: false, today: "2026-12-23", calls: [] };
  let tick = 0;
  // Postgres style: microseconds and an offset, unlike JS "…Z".
  const now = () => `2026-12-23T12:32:0${tick++}.120000+00:00`;
  const write = manual_note => {
    state.writes++;
    const at = now();
    state.row = { created_at: state.row?.created_at ?? at, updated_at: at, manual_note };
  };
  if (note !== undefined) { write(note); state.writes = 0; }
  const db = {
    async rpc(name) {
      state.calls.push(name);
      assert.equal(name, "eod_summary");
      return { data: { created: 1, in_progress: 1, completed: 1 }, error: null };
    },
    from(table) {
      assert.ok(["tasks", "eod_reports"].includes(table));
      const where = {};
      let kind = "read", values;
      const q = {
        select: () => q, neq: () => q, not: () => q,
        eq: (column, value) => ((where[column] = value), q),
        insert: v => ((kind = "insert"), (values = v), q),
        update: v => ((kind = "update"), (values = v), q),
        maybeSingle: async () => state.readFails
          ? { data: null, error: { message: "unavailable" } } : { data: state.row, error: null },
        then: (resolve, reject) => answer().then(resolve, reject),
      };
      async function answer() {
        state.calls.push(`${table} ${kind}`);
        if (kind === "read") return { count: 2, error: null };
        // With the flag on, the database fills the counts and must be sent none.
        assert.equal(values.auto_summary === null, dbCounts);
        const stale = kind === "insert"
          ? state.row !== null
          : (assert.equal(where.employee_id, "me"), assert.equal(where.report_date, state.today),
            state.row?.updated_at !== where.updated_at);
        if (stale) return kind === "insert" ? { data: null, error: { code: "23505" } } : { data: [], error: null };
        write(values.manual_note);
        if (state.loseReply) throw new Error("reply lost");
        return { data: [state.row], error: null };
      }
      return q;
    },
  };
  const { saveEodNote } = load("../app/(dashboard)/tasks/actions.ts", {
    "next/cache": { revalidatePath() {} },
    "@/lib/eod": eod,
    "@/lib/auth": { getUserAccess: async () => ({ isAdmin: admin, profile: { id: "me" } }) },
    "@/lib/supabase/server": { createClient: async () => db },
    "@/lib/time": { localDateISO: () => state.today },
    "@/lib/tasks": { NOTE_COLORS: [] },
  }, { EOD_ATOMIC_SAVE: String(dbCounts) });
  return { state, db, save: saveEodNote, load: () => eod.loadMyEod(db, "me", state.today) };
}
const date = "2026-12-23";

test("loadMyEod tells a missing report from a failed read", async () => {
  const report = { manual_note: "hi", created_at: "a", updated_at: null };
  const db = (answer, seen = []) => {
    const q = { from: () => q, select: c => (seen.push(c), q), eq: (...a) => (seen.push(a.join("=")), q), maybeSingle: answer };
    return q;
  };
  const seen = [];
  assert.deepEqual(await eod.loadMyEod(db(async () => ({ data: report, error: null }), seen), "me", date), { state: "ok", report });
  assert.deepEqual(seen, ["manual_note, created_at, updated_at", "employee_id=me", `report_date=${date}`]);
  assert.deepEqual(await eod.loadMyEod(db(async () => ({ data: null, error: null })), "me", date), { state: "ok", report: null });
  assert.deepEqual(await eod.loadMyEod(db(async () => ({ data: null, error: {} })), "me", date), { state: "failed" });
  assert.deepEqual(await eod.loadMyEod(db(async () => { throw new Error("offline"); }), "me", date), { state: "failed" });
});

for (const dbCounts of [false, true]) {
  const via = dbCounts ? " (database counts)" : " (app counts)";

  test("a failed lookup never costs the saved note, and a retry recovers it" + via, async () => {
    const s = server({ note: "important", dbCounts });
    s.state.readFails = true;
    assert.deepEqual(await s.load(), { state: "failed" });
    const refused = await s.save("", { date, basedOn: null });
    assert.equal(refused.ok, false);
    assert.equal(refused.conflict, undefined);
    s.state.readFails = false;
    assert.equal((await s.load()).report.manual_note, "important");
    const blank = await s.save("", { date, basedOn: null });
    assert.equal(blank.ok, false);
    assert.equal(blank.conflict.note, "important");
    assert.equal(s.state.writes, 0);
    assert.equal(s.state.row.manual_note, "important");
  });

  test("two tabs: the second save asks before replacing the first" + via, async () => {
    const s = server({ dbCounts });
    const first = await s.save(" from tab one ", { date, basedOn: null });
    assert.equal(first.ok, true);
    assert.equal(first.savedAt, s.state.row.updated_at);
    const second = await s.save("from tab two", { date, basedOn: null });
    assert.deepEqual(second.conflict, { note: "from tab one", updatedAt: first.savedAt });
    assert.equal(s.state.row.manual_note, "from tab one");
    const replaced = await s.save("from tab two", { date, basedOn: second.conflict.updatedAt });
    assert.equal(replaced.ok, true);
    // Tab one is now the stale one.
    assert.equal((await s.save("edit", { date, basedOn: first.savedAt })).conflict.note, "from tab two");
    assert.equal((await s.save("edit", { date, basedOn: replaced.savedAt })).ok, true);
  });

  test("retrying after a lost reply succeeds without a second write" + via, async () => {
    const s = server({ dbCounts });
    await s.save("done", { date, basedOn: null });
    const again = await s.save("done", { date, basedOn: null });
    assert.deepEqual(again, { ok: true, savedAt: s.state.row.updated_at });
    assert.equal(s.state.writes, 1);
  });

  test("simultaneous saves from the same version: one wins, the rest are asked" + via, async () => {
    const s = server({ dbCounts });
    for (const round of ["first", "edit"]) {
      const basedOn = s.state.row?.updated_at ?? null, before = s.state.writes;
      const results = await Promise.all([1, 2, 3].map(i => s.save(`${round} ${i}`, { date, basedOn })));
      const [won] = results.filter(r => r.ok);
      assert.equal(results.filter(r => r.ok).length, 1);
      assert.equal(s.state.writes, before + 1);
      assert.equal(won.savedAt, s.state.row.updated_at);
      for (const lost of results.filter(r => !r.ok)) {
        assert.deepEqual(lost.conflict, { note: s.state.row.manual_note, updatedAt: s.state.row.updated_at });
      }
    }
  });

  test("a lost reply is confirmed only by reading the stored report" + via, async () => {
    const s = server({ dbCounts });
    s.state.loseReply = true;
    assert.deepEqual(await s.save("landed", { date, basedOn: null }), { ok: true, savedAt: s.state.row.updated_at });
    s.state.readFails = true;
    const unsure = await s.save("landed too", { date, basedOn: s.state.row.updated_at });
    assert.equal(unsure.ok, false);
    assert.equal(unsure.conflict, undefined);
    assert.equal(s.state.writes, 2);
    assert.ok(!s.state.calls.includes("save_my_eod_v1"));
    if (dbCounts) assert.ok(!s.state.calls.includes("eod_summary"));
  });
}

test("a tab left open past midnight cannot write into the new day", async () => {
  const s = server();
  s.state.today = "2026-12-24";
  const res = await s.save("yesterday's note", { date, basedOn: null });
  assert.equal(res.ok, false);
  assert.equal(res.newDay, true);
  assert.equal(s.state.writes, 0);
});

test("untrusted arguments and owners are refused; a blank first report is allowed", async () => {
  const s = server();
  for (const [note, opts] of [
    [null], [{}], ["x".repeat(10001)], ["ok", { date: "today" }], ["ok", { date: 5 }], ["ok", { date: null }],
    ["ok", { basedOn: "whenever" }], ["ok", { basedOn: {} }], ["ok", { basedOn: 0 }],
  ]) assert.equal((await s.save(note, opts)).ok, false);
  assert.equal(s.state.writes, 0);
  assert.equal((await s.save("", { date, basedOn: null })).ok, true);
  assert.equal(s.state.row.manual_note, null);
  const owner = server({ admin: true });
  assert.equal((await owner.save("hi", { date })).ok, false);
  assert.equal(owner.state.writes, 0);
});

test("the form offers no way to submit until the lookup succeeds", () => {
  const { EodNoteForm } = load("../components/tasks/eod-note-form.tsx", {
    "next/navigation": { useRouter: () => ({ refresh() {} }) }, "@/lib/eod": eod, "@/lib/time": time,
  });
  const html = lookup => require("react-dom/server").renderToStaticMarkup(
    require("react").createElement(EodNoteForm, { date, lookup }));
  const failed = html({ state: "failed" });
  assert.match(failed, /Retry/);
  assert.doesNotMatch(failed, /<textarea|Submit report/);
  assert.match(html({ state: "ok", report: null }), /<textarea[\s\S]*Submit report/);
  const sent = html({ state: "ok", report: { manual_note: "my note", created_at: "2026-12-23T12:32:00+00:00", updated_at: null } });
  assert.match(sent, /Report sent at 6:02 PM[\s\S]*my note[\s\S]*Edit report/);
  assert.doesNotMatch(sent, /<textarea|Submit report/);
});
