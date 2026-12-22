import test from "node:test";
import assert from "node:assert/strict";
import {
  billingFileProblem,
  billingExtensions,
  invoiceId,
} from "../lib/billing-file.ts";
import { authorizedCron } from "../lib/cron-auth.ts";

test("cron authorization requires a configured secret and an exact bearer token", () => {
  assert.ok(authorizedCron("Bearer example", "example"));
  for (const header of [null, "example", "Bearer Example", "Bearer short"]) {
    assert.equal(authorizedCron(header, "example"), false);
  }
  assert.equal(authorizedCron("Bearer ", ""), false);
});

test("billing accepts approved signatures and derives storage extensions from type", async () => {
  const pdf = new File(["%PDF-1.7"], "sample", { type: "application/pdf" });
  assert.equal(await billingFileProblem(pdf), null);
  assert.equal(billingExtensions[pdf.type], "pdf");
  assert.ok(
    await billingFileProblem(
      new File([""], "empty", { type: "application/pdf" }),
    ),
  );
  assert.ok(
    await billingFileProblem(new File(["text"], "note", { type: "image/png" })),
  );
  assert.ok(
    await billingFileProblem(
      new File(["<svg/>"], "drawing", { type: "image/svg+xml" }),
    ),
  );
  assert.ok(invoiceId.test("11111111-1111-1111-1111-111111111111"));
  assert.equal(invoiceId.test("invalid"), false);
});
