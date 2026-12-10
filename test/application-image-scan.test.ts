import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
  assessGrypeReport,
  formatScanAssessment,
} from "../src/application-images/scan-policy.ts";
import {
  executeOciPackageBatch,
  OciPackageOperationError,
} from "../src/stages/package-stage/oci-package-results.ts";

const policy = ["high", "critical"] as const;
const sentinel = "fixture-private-name";
const report = (...values: unknown[]) => ({
  matches: values.map((severity) => ({
    vulnerability: { id: sentinel, severity },
  })),
  ignoredMatches: [{ vulnerability: { id: sentinel, severity: "Critical" } }],
});

test("the client's mixed report is valid, fully counted, and fail-closed", () => {
  const assessment = assessGrypeReport(
    {
      matches: [
        { vulnerability: { id: "fixture-high", severity: "High" } },
        { vulnerability: { id: "fixture-unrated", severity: "Unknown" } },
      ],
    },
    [...policy],
  );
  assert.equal(assessment.blocked, true);
  assert.deepEqual(assessment.counts, {
    critical: 0,
    high: 1,
    medium: 0,
    low: 0,
    negligible: 0,
    unknown: 1,
  });
  assert.equal(assessment.onUnknown, "block");
});

test("Unknown is a separate policy; rated fail_on is an exact set", () => {
  for (const setting of [undefined, "block", "allow"] as const) {
    const r = assessGrypeReport(report(" Unknown "), [...policy], setting);
    assert.equal(r.blocked, setting !== "allow");
    assert.deepEqual(r.counts, {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      negligible: 0,
      unknown: 1,
    });
    assert.equal(formatScanAssessment(r).includes(sentinel), false);
  }
  const all = assessGrypeReport(
    report(
      "HIGH",
      "high",
      " Critical ",
      "Medium",
      "Low",
      "Negligible",
      "Unknown",
    ),
    [...policy],
    "allow",
  );
  assert.equal(all.blocked, true);
  assert.deepEqual(all.counts, {
    critical: 1,
    high: 2,
    medium: 1,
    low: 1,
    negligible: 1,
    unknown: 1,
  });
  assert.equal(assessGrypeReport(report("Critical"), ["high"]).blocked, false);
  const empty = assessGrypeReport(report(), [...policy]);
  assert.equal(empty.blocked, false);
  assert.deepEqual(Object.values(empty.counts), [0, 0, 0, 0, 0, 0]);
});

test("malformed reports fail without echoing report data or partial counts", () => {
  for (const value of [
    null,
    {},
    { matches: {} },
    { matches: [{}] },
    { matches: [{ vulnerability: { id: " ", severity: "high" } }] },
    ...[null, undefined, "", 42, sentinel].map((s) => report("High", s)),
  ]) {
    for (const setting of ["allow", "block"] as const) {
      assert.throws(
        () => assessGrypeReport(value, [...policy], setting),
        (e: Error) =>
          e.message.includes("invalid scanner output") &&
          !e.message.includes(sentinel) &&
          !e.message.includes("high="),
      );
    }
  }
});

test("mixed rejection survives the real batch formatter and prevents all finalization", async () => {
  const finalized: string[] = [];
  await assert.rejects(
    executeOciPackageBatch(
      ["clean", "blocked"].map((target) => ({
        target,
        prepare: async () => {
          const r = assessGrypeReport(
            target === "clean"
              ? report()
              : report("High", "Critical", "Unknown"),
            [...policy],
            "allow",
          );
          if (r.blocked)
            throw new OciPackageOperationError(
              "Grype vulnerability policy",
              undefined,
              r,
            );
          return target;
        },
        finalize: async () => {
          finalized.push(target);
          return { result: target, publishedReference: "unexpected" };
        },
      })),
      async () => {},
    ),
    (e: Error) => {
      assert.match(
        e.message,
        /"blocked" failed during Grype vulnerability policy/,
      );
      assert.match(
        e.message,
        /critical=1 high=1 medium=0 low=0 negligible=0 unknown=1 fail_on=high,critical on_unknown=allow/,
      );
      assert.equal(e.message.includes(sentinel), false);
      return true;
    },
  );
  assert.deepEqual(finalized, []);
});
