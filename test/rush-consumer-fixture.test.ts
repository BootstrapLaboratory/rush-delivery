import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseRushToolchain } from "../src/rush-toolchain/parse.ts";
import {
  consumerCliEnv,
  dependency,
  prepareConsumer,
} from "./scripts/lib/rush-consumer-fixture.mjs";

test("the synthetic Dagger checkout does not inherit the framework PR's Git coordinates", () => {
  const host = Object.freeze({
    GITHUB_REF: "refs/pull/42/merge",
    GITHUB_SHA: "a".repeat(40),
    CI: "true",
    PATH: "/usr/bin",
  });
  assert.deepEqual(consumerCliEnv(host), { CI: "true", PATH: "/usr/bin" });
  assert.equal(host.GITHUB_REF, "refs/pull/42/merge");
  assert.deepEqual(consumerCliEnv({ CI: "true" }), { CI: "true" });
});

test("consumer controls vary execution identity without changing the configured bootstrap", () => {
  for (const [mode, ids] of [
    ["fresh", [1001, 1002]],
    ["existing", [1000, 1000]],
    ["v1", [0, 0]],
    ["absent", [0, 0]],
  ] as const) {
    const f = prepareConsumer(mode);
    try {
      assert.deepEqual(f.ids, ids);
      const file = (name: string) => path.join(f.repo, name);
      const base = file(".dagger/toolchains/rush.yaml");
      if (mode === "absent") assert.ok(!fs.existsSync(base));
      else {
        const definition = parseRushToolchain(fs.readFileSync(base, "utf8"));
        assert.equal(definition.downloads.length, 1);
        if (mode === "v1") assert.match(definition.version, /\/v1$/);
        else
          assert.deepEqual("run_as" in definition && definition.run_as, {
            uid: ids[0],
            gid: ids[1],
          });
      }
      const worker = JSON.parse(
        fs.readFileSync(file("apps/matrix-worker/package.json"), "utf8"),
      );
      assert.equal(worker.dependencies[dependency], "1.0.0");
      assert.equal(
        worker.scripts.test.includes("identity/temp.py"),
        mode !== "absent",
      );
      assert.equal(f.git("status", "--short"), "");
    } finally {
      f.cleanup();
    }
  }
});
