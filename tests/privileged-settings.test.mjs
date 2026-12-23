import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// The real server files with a fake environment and session. The settings are
// read on each call, so both the configured and the unset behaviour are covered.
const load = (path, modules, env) => {
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, { exports, process: { env }, require: (key) => modules[key] });
  return exports;
};

// The fallback addresses are read from the source, so they are written once.
const source = readFileSync(new URL("../lib/auth.ts", import.meta.url), "utf8");
const fallback = (setting) => source.match(new RegExp(`${setting}, "([^"]+)"`))[1];
const OPERATORS = [
  { setting: "PASSWORD_ADMIN_USER_ID", can: "canSetPasswords", role: "admin", wrong: ["employee", "team_lead", "hr_management"] },
  { setting: "INVOICE_SIGNER_USER_ID", can: "canSignInvoices", role: "hr_management", wrong: ["employee", "team_lead"] },
];

function auth({ id = "me", email = "someone@example.test", role, off = false, env = {}, session = id }) {
  const row = { id, email, role, deactivated_at: off ? "2026-01-01" : null, profile_departments: [] };
  const query = { select: () => query, eq: () => query, single: async () => ({ data: row }) };
  const client = {
    auth: {
      getClaims: async () => ({ data: { claims: { sub: id } } }),
      getUser: async () => (session ? { data: { user: { id: session } } } : { data: { user: null }, error: new Error("no session") }),
    },
    from: () => query,
  };
  return load("lib/auth.ts", {
    react: { cache: (fn) => fn },
    "next/navigation": { redirect: () => { throw new Error("redirected"); } },
    "@/lib/supabase/server": { createClient: async () => client },
  }, env);
}

for (const { setting, can, role, wrong } of OPERATORS) {
  const allowed = async (options) => Boolean((await auth({ role, ...options }).getUserAccess())?.[can]);
  const email = fallback(setting);

  test(`${setting} set: only that account id, never the email`, async () => {
    const env = { [setting]: "me" };
    assert.equal(await allowed({ env }), true);
    assert.equal(await allowed({ env, id: "other", email }), false);
    assert.equal(await allowed({ env, off: true }), false);
    for (const r of wrong) assert.equal(await allowed({ env, email, role: r }), false, r);
  });

  test(`${setting} unset: the fallback account keeps it, with the same role and active checks`, async () => {
    for (const env of [{}, { [setting]: "" }]) {
      assert.equal(await allowed({ env, email }), true);
      assert.equal(await allowed({ env, email: email.toUpperCase() }), true);
      assert.equal(await allowed({ env }), false);
      assert.equal(await allowed({ env, email: null }), false);
      assert.equal(await allowed({ env, email, off: true }), false);
      for (const r of wrong) assert.equal(await allowed({ env, email, role: r }), false, r);
    }
  });
}

test("one setting does not grant the other permission", async () => {
  const access = await auth({ role: "admin", env: { PASSWORD_ADMIN_USER_ID: "me", INVOICE_SIGNER_USER_ID: "other" } }).getUserAccess();
  assert.equal(access.canSetPasswords, true);
  assert.equal(access.canSignInvoices, false);
});

test("a sensitive action needs the current session to be the same person", async () => {
  assert.equal(await auth({ role: "admin" }).verifyOperator("me"), true);
  assert.equal(await auth({ role: "admin", session: "other" }).verifyOperator("me"), false);
  assert.equal(await auth({ role: "admin", session: null }).verifyOperator("me"), false);
});

test("password reset links use PORTAL_ORIGIN when set, and a safe origin when not", async () => {
  const link = async (env, origin = null) => {
    let sent;
    const { requestPasswordReset } = load("app/forgot-password/actions.ts", {
      "next/headers": { headers: async () => new Headers(origin ? { origin } : {}) },
      "@/lib/supabase/server": {
        createClient: async () => ({ auth: { resetPasswordForEmail: async (_email, options) => { sent = options?.redirectTo; return {}; } } }),
      },
    }, env);
    const form = new FormData();
    form.set("email", "someone@example.test");
    assert.equal((await requestPasswordReset({}, form)).error, null);
    return sent;
  };
  const to = (origin) => `${origin}/auth/confirm?next=/reset-password`;
  const PORTAL_ORIGIN = "https://portal.example.test";
  const hosted = { VERCEL: "1", VERCEL_URL: "build-1.example.test", NODE_ENV: "production" };

  assert.equal(await link({ ...hosted, PORTAL_ORIGIN }, "https://other.example.test"), to(PORTAL_ORIGIN));
  assert.equal(await link({ PORTAL_ORIGIN, NODE_ENV: "development" }), to(PORTAL_ORIGIN));
  assert.equal(await link(hosted, "https://live.example.test"), to("https://live.example.test"));
  assert.equal(await link(hosted), to("https://build-1.example.test"));
  // Off Vercel nothing vouches for the request's origin, so it is not used.
  assert.equal(await link({ NODE_ENV: "production" }, "https://other.example.test"), undefined);
  assert.equal(await link({ NODE_ENV: "development" }, "https://other.example.test"), to("http://localhost:3000"));
});
