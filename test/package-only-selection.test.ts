import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertPackageOnlyInputs,
  assertPackageOnlySelection,
  parsePackageOnlySelection,
} from "../src/stages/package-stage/package-only-selection.ts";

test("explicit OCI selection preserves order and validates the whole list against the source inventory", () => {
  const eligible = new Set(["alpha", "zulu"]);
  const selected = parsePackageOnlySelection('["zulu","alpha"]');
  assert.deepEqual(selected, ["zulu", "alpha"]);
  assert.doesNotThrow(() => assertPackageOnlySelection(selected, eligible));
  for (const invalid of ["managed", "unknown", "Alpha"]) {
    assert.throws(
      () => assertPackageOnlySelection(["zulu", invalid], eligible),
      /not a declared package-only OCI target/,
    );
  }
});

test("explicit OCI selection does not coerce, trim, deduplicate or accept paths, options or prototype names", () => {
  for (const value of [
    "",
    "{",
    "null",
    "{}",
    '"target"',
    "[]",
    '["ok","ok"]',
    ...[
      null,
      1,
      {},
      [],
      "",
      " ",
      " ok",
      "ok\n",
      "../ok",
      "a/b",
      "a\\b",
      ".",
      "..",
      "--all",
      "prototype",
      "__proto__",
      "constructor",
      "toString",
    ].map((item) => JSON.stringify(["ok", item])),
  ]) {
    assert.throws(() => parsePackageOnlySelection(value), /targetsJson/);
  }
});

test("explicit OCI requires exact SHA even in dry-run and both capabilities before live Build", () => {
  const sha = "0123456789abcdef".repeat(2) + "01234567";
  for (const dryRun of [false, true]) {
    for (const invalid of [
      "",
      sha.slice(1),
      sha.toUpperCase(),
      sha + "\n",
      " " + sha,
      "x".repeat(40),
    ]) {
      assert.throws(
        () => assertPackageOnlyInputs(invalid, dryRun, "ghcr", true),
        /lowercase Git/,
      );
    }
  }
  assert.doesNotThrow(() => assertPackageOnlyInputs(sha, true, "off", false));
  assert.doesNotThrow(() => assertPackageOnlyInputs(sha, false, "ghcr", true));
  assert.throws(
    () => assertPackageOnlyInputs(sha, false, "off", true),
    /configured provider/,
  );
  assert.throws(
    () => assertPackageOnlyInputs(sha, false, "ghcr", false),
    /private scan evidence socket/,
  );
});
