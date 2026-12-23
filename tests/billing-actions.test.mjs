import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as file from "../lib/billing-file.ts";
import * as money from "../lib/money.ts";

const { outputText } = ts.transpileModule(readFileSync(new URL("../app/(dashboard)/billing/actions.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const ID = "11111111-1111-1111-1111-111111111111";

/** The real actions on a stand-in: `reads` is the invoice as first read, `writes` what the update matched. */
function billing({ access = { profile: { id: "hr" }, departmentIds: [ID] }, reads = { status: "pending" }, writes = [{ id: ID }] } = {}) {
  const files = new Set(), calls = [];
  const from = () => {
    let op = "select";
    const q = { eq: (...a) => { calls.push(`${op} ${a}`); return q; }, select: () => q };
    for (const name of ["insert", "update", "delete"]) q[name] = () => { op = name; calls.push(name); return q; };
    q.maybeSingle = q.single = async () => ({ data: reads, error: null });
    q.then = (ok) => Promise.resolve({ data: writes, error: null }).then(ok);
    return q;
  };
  const storage = { from: () => ({ upload: async (p) => { files.add(p); return { error: null }; }, remove: async (ps) => ps.forEach((p) => files.delete(p)) }) };
  const modules = {
    "next/cache": { revalidatePath() {} }, "next/server": { after() {} }, "@/lib/billing-file": file, "@/lib/money": money,
    "@/lib/auth": { getUserAccess: async () => access, requireBillingManager: async () => access },
    "@/lib/supabase/server": { createClient: async () => ({ from }) },
    "@/lib/supabase/admin": { createAdminClient: () => ({ from, storage }) },
  };
  const exports = {};
  runInNewContext(outputText, { exports, require: (k) => modules[k] ?? {}, File, Buffer, Date });
  return { ...exports, files, calls };
}
const form = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); return f; };
const proof = () => form({ invoice_id: ID, file: new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], "p.png", { type: "image/png" }) });

test("an invoice is settled once, and a refused proof leaves no file behind", async () => {
  const ok = billing();
  assert.equal((await ok.clearInvoice({}, proof())).error, null);
  assert.equal(ok.files.size, 1);
  assert.ok(ok.calls.includes("update status,pending"));

  const settled = billing({ reads: { status: "cleared" } });
  assert.match((await settled.clearInvoice({}, proof())).error, /no longer pending/);
  assert.equal(settled.files.size, 0);

  const raced = billing({ writes: [] }); // someone else settled it during the upload
  assert.match((await raced.clearInvoice({}, proof())).error, /no longer pending/);
  assert.equal(raced.files.size, 0);

  const gone = billing({ writes: [] });
  assert.match((await gone.uploadSignedInvoice({}, proof())).error, /Could not attach/);
  assert.equal(gone.files.size, 0);
});

test("posting refuses made-up currencies and impossible amounts; deleting needs an active account", async () => {
  const post = (extra) => { const b = billing(); return b.createPostedInvoice({}, form({ vendor_name: "V", department_id: ID, reason: "R", amount: "5", currency: "INR", ...extra })).then((r) => [r.error, b.calls.includes("insert")]); };
  assert.match((await post({ currency: "<x>" }))[0], /currency/);
  for (const amount of ["NaN", "1e400", "-1", "0", "1e12"]) assert.deepEqual(await post({ amount }), ["Enter a valid amount.", false]);
  assert.match((await post({ reason: "x".repeat(2001) }))[0], /too long/);

  const out = billing({ access: null });
  await out.deleteInvoice(form({ invoice_id: ID }));
  assert.deepEqual(out.calls, []);
});
