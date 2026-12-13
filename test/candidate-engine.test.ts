import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("host qualification refuses an inherited session even with a named endpoint", () => {
  for (const [extra, expected] of [
    [{}, 0],
    [{ DAGGER_SESSION_PORT: "1234" }, 1],
    [{ DAGGER_SESSION_PORT: "" }, 1],
    [{ DAGGER_SESSION_TOKEN: "" }, 1],
    [{ _EXPERIMENTAL_DAGGER_RUNNER_HOST: "stale" }, 1],
  ] as const) {
    const result = spawnSync(
      "bash",
      ["test/scripts/lib/candidate-engine.sh", "--require-host"],
      {
        env: {
          PATH: process.env.PATH,
          DAGGER_LEAVE_OLD_ENGINE: "true",
          DAGGER_ENGINE: "container+docker://rd-beta32-fixture",
          ...extra,
        },
      },
    );
    assert.equal(result.status, expected);
  }
});

const client = "client-version=v1.0.0-beta.32";
const server = "server-version=v1.0.0-beta.32+1a5c6d85";
test("OCI cold ping requires the exact pair on the same connection record", () => {
  for (const [input, status] of [
    [
      `3 : \u001b[33m12:00 INF connected name=fixture ${client} ${server}\u001b[0m\n`,
      0,
    ],
    [`INF unrelated log ${client} ${server}`, 1],
    [`0 INF connected ${client} ${server}0`, 1],
    [`0 INF connected ${client}x ${server}`, 1],
    [`0 INF connected ${client}\n0 INF connected ${server}`, 1],
    ["PRIVATE-FIXTURE-ONLY", 1],
  ] as const) {
    const r = spawnSync(
      "bash",
      [
        "-c",
        "source test/scripts/lib/candidate-engine.sh; rd_check_handshake /dev/stdin",
      ],
      { input, encoding: "utf8" },
    );
    assert.equal(r.status, status);
    assert.doesNotMatch(r.stdout + r.stderr, /PRIVATE-FIXTURE/);
  }
});

test("cache qualification rejects an ambient or stable endpoint before docker", () => {
  for (const host of ["", "container+docker://dagger-engine-v0.21.12"]) {
    const r = spawnSync(
      process.execPath,
      ["test/scripts/run-rush-cache-registry.mjs"],
      {
        env: {
          PATH: "/no-executables",
          DAGGER_ENGINE: host,
          DAGGER_LEAVE_OLD_ENGINE: "true",
        },
        encoding: "utf8",
      },
    );
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Select a job-owned beta.32 engine/);
    assert.doesNotMatch(r.stderr, /ENOENT/);
  }
});
