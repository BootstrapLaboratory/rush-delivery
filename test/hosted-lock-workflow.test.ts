import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

test("hosted lock gate runs distinct real Actions against one module, with a specific negative control", () => {
  const workflow = parse(
    fs.readFileSync(".github/workflows/beta32-action-smoke.yml", "utf8"),
  );
  const {
    verify,
    protected: delivery,
    ordinary,
    local,
    drift,
    forbidden,
    audit,
  } = workflow.jobs;
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.equal(delivery.needs, "verify");
  assert.equal(delivery.if, undefined);
  for (const job of [verify, delivery, ordinary, local, drift]) {
    const checkout = job.steps.find((s: { uses?: string }) =>
      s.uses?.startsWith("actions/checkout@"),
    );
    assert.equal(checkout.with.path, "framework");
    assert.equal(checkout.with.ref, "${{ inputs.framework_sha }}");
    assert.equal(checkout.with["persist-credentials"], false);
    const step = job.steps.find((s: { id?: string }) =>
      ["delivery", "check"].includes(s.id ?? ""),
    );
    assert.equal(
      step.uses,
      job === verify || job === drift
        ? "./framework/verify-lock"
        : "./framework",
    );
    assert.equal(step.with.module, "${{ env.MODULE }}");
    assert.equal(
      step.with["git-sha"],
      job === drift
        ? "${{ steps.fixture.outputs.drift }}"
        : "${{ steps.fixture.outputs.complete }}",
    );
    if (job === delivery)
      assert.equal(
        step.with["verified-lock"],
        "${{ needs.verify.outputs.receipt }}",
      );
    if (job === local) assert.equal(step.with["source-mode"], "local_copy");
    else assert.equal(step.with["source-mode"], undefined);
  }
  assert.match(drift.steps.at(-1).run, /lock-drift/);
  assert.equal(forbidden.needs, "drift");
  assert.match(forbidden.if, /needs.drift.outputs.receipt != ''/);
  assert.deepEqual(
    new Set(audit.needs),
    new Set(["verify", "protected", "ordinary", "local", "drift", "forbidden"]),
  );
});
