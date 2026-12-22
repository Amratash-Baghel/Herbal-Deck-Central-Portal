import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Run the real server guards against synthetic identities. No external sessions.
const { outputText } = ts.transpileModule(
  readFileSync(new URL("../lib/auth.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
);

function session(role, { active=true, department="studio", env={}, verified=true }={}) {
  const row = {
    role, id:"synthetic", deactivated_at:active ? null : "2026-01-01",
    profile_departments:[{departments:{id:"group",slug:department}}],
  };
  const client = {
    auth: {
      getClaims: async () => ({ data:{ claims:{ sub:row.id } } }),
      getUser: async () => ({ data:{ user:verified ? {id:row.id} : null } }),
    },
    from(table) { assert.equal(table,"profiles"); return this; },
    select() { return this; },
    eq(key,value) { assert.equal(key,"id"); assert.equal(value,row.id); return this; },
    async single() { return { data:row }; },
  };
  const modules = {
    react: {cache:fn=>fn},
    "next/navigation": { redirect:()=>{throw new Error("redirected");} },
    "@/lib/supabase/server": {createClient:async()=>client},
  };
  const exports={};
  runInNewContext(outputText,{ exports, process:{env},require:key=>modules[key] });
  return exports;
}

test("employee, team lead, HR and owner receive the expected module permissions", async () => {
  for(const [role,manage,reports] of [
    ["employee",false,false], ["team_lead",false,true], ["hr_management",true,true], ["admin",true,true],
  ]){
    const access=await session(role).getUserAccess();
    assert.equal(access.canManageUsers,manage);
    assert.equal(access.canManageBilling,manage);
    assert.equal(access.canViewReports,reports);
    assert.equal(access.canViewDeptInvoices,reports);
    assert.equal(access.canSetPasswords,false);
    assert.equal(access.canSignInvoices,false);
  }
  const hr=await session("employee",{department:"hr-management"}).getUserAccess();
  assert.equal(hr.canManageUsers,true);
  assert.equal(hr.canManageBilling,true);
});

test("deactivation removes profile and module access for every role", async () => {
  for(const role of ["admin","team_lead","hr_management","employee"]) {
    const inactive=session(role,{active:false});
    assert.equal(await inactive.getProfile(),null);
    assert.equal(await inactive.getUserAccess(),null);
    await assert.rejects(inactive.requireUserManager(), /redirected/);
    await assert.rejects(inactive.requireBillingManager(), /redirected/);
    await assert.rejects(inactive.requireReportViewer(), /redirected/);
  }
});

test("special operations require matching account IDs, roles and a verified identity", async () => {
  const env={PASSWORD_ADMIN_USER_ID:"synthetic",INVOICE_SIGNER_USER_ID:"synthetic"};
  const admin=session("admin",{env});
  assert.equal((await admin.getUserAccess()).canSetPasswords,true);
  assert.equal(await admin.verifyOperator("synthetic"),true);
  assert.equal(await admin.verifyOperator("different"),false);
  assert.equal(await session("admin",{verified:false}).verifyOperator("synthetic"),false);
  const hr=await session("hr_management",{env}).getUserAccess();
  assert.equal(hr.canSetPasswords,false);
  assert.equal(hr.canSignInvoices,true);
  assert.equal((await session("employee",{env}).getUserAccess()).canSignInvoices,false);
});
