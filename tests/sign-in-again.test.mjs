import test from "node:test";
import assert from "node:assert/strict";
import { mustSignInAgain } from "../lib/sign-in-again.ts";

test("older sign-ins end at the cutoff; new ones and unknown shapes are left alone", () => {
  const cutoff = 1_000_000_000, s = cutoff / 1000;
  const at = (...t) => ({ amr: t.map((timestamp) => ({ method: "password", timestamp })) });
  const check = (claims, now) => mustSignInAgain(claims, now, cutoff);
  assert.equal(check(at(s - 60), cutoff - 1), false); // not yet
  assert.equal(check(at(s - 60), cutoff), true);
  assert.equal(check(at(s - 60), cutoff * 2), true);
  assert.equal(check(at(s), cutoff * 2), false); // signed in again
  assert.equal(check(at(s - 60, s + 5), cutoff * 2), false);
  for (const claims of [null, undefined, {}, { amr: [] }, { amr: ["pwd"] }, { amr: [null] }, { amr: [{ method: "x" }] }, { amr: "x" }]) {
    assert.equal(check(claims, cutoff * 2), false);
  }
});
