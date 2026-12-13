// Phase 1 only: reproduce the v0.12.0 gap and prove the test itself can pass.
// The positive control is a separate harness, not a supported module option.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { consumerCliEnv, fingerprint } from "./lib/rush-consumer-fixture.mjs";
import { fixture, managed } from "./lib/rush-entrypoint-fixture.mjs";

const engine = "v0.21.12";
const release = "github.com/BootstrapLaboratory/rush-delivery@v0.12.0";
const image =
  "docker.io/library/postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7";
const envName = "RD_PHASE1_TEST_DATABASE_URL";
const script = fileURLToPath(import.meta.url);
const exec = promisify(execFile);
let controlStage = "toolchain";
const settings = {
  env: consumerCliEnv({ ...process.env, DAGGER_NO_NAG: "1", NO_COLOR: "1" }),
  timeout: 420_000,
  killSignal: "SIGKILL",
  maxBuffer: 8 * 1024 * 1024,
};

const probe = `const assert = require("node:assert/strict");
const { writeFileSync, readFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const stage = process.argv[2];
assert.deepEqual([process.getuid(), process.getgid()], [1001, 1002]);
if (stage === "test") {
  assert.equal(readFileSync(".phase1-build", "utf8"), "build");
  assert.equal(readFileSync(".phase1-lint", "utf8"), "lint");
  const url = process.env[${JSON.stringify(envName)}];
  if (!url) throw new Error("RD_PHASE1_BUILD_LINT_PASSED_BUT_TEST_DATABASE_URL_MISSING");
  const parsed = new URL(url);
  const sql = "BEGIN; CREATE TEMP TABLE rd_probe(n integer); INSERT INTO rd_probe VALUES (42); SELECT n FROM rd_probe; ROLLBACK;";
  const result = spawnSync("psql", ["-XqAtw", "-v", "ON_ERROR_STOP=1", "-c", sql], {
    env: {
      PATH: process.env.PATH,
      PGHOST: parsed.hostname,
      PGPORT: parsed.port,
      PGUSER: parsed.username,
      PGPASSWORD: parsed.password,
      PGDATABASE: parsed.pathname.slice(1),
      PGCONNECT_TIMEOUT: "5",
    },
    encoding: "utf8", timeout: 15_000,
  });
  if (result.status !== 0 || result.stdout?.trim() !== "42")
    throw new Error("RD_PHASE1_DATABASE_QUERY_FAILED");
  writeFileSync(".phase1-test", "42");
} else {
  assert.equal(process.env[${JSON.stringify(envName)}], undefined);
  if (stage === "build" || stage === "lint") writeFileSync(".phase1-" + stage, stage);
}
console.log("RD_PHASE1_STAGE_" + stage.toUpperCase() + "_OK");`;

async function runControl(repoPath) {
  // Use the generated SDK and existing production toolchain helpers; all
  // service creation/client setup below belongs to this test harness only.
  registerHooks({
    resolve(specifier, context, next) {
      return specifier === "@dagger.io/dagger"
        ? {
            url: new URL("../../clients/dagger/core.js", import.meta.url).href,
            shortCircuit: true,
          }
        : next(specifier, context);
    },
  });
  const { connection, dag } = await import("../../clients/dagger/core.js");
  const { prepareRushContainer, installRush } =
    await import("../../src/rush/container.ts");
  const { buildRushLifecycleSteps } =
    await import("../../src/rush/rush-command-plan.ts");

  await connection(async () => {
    const repo = dag.host().directory(repoPath);
    const prepared = await prepareRushContainer(repo);
    const client = prepared
      .withUser("0:0")
      .withWorkdir("/")
      .withExec([
        "sh", "-ec",
        "apt-get update && apt-get install -y --no-install-recommends postgresql-client",
      ])
      .withUser("1001:1002")
      .withWorkdir("/workspace");
    const [build, lint, test] = buildRushLifecycleSteps([managed]);
    controlStage = "install/build/lint";
    const preTest = installRush(client)
      .withEnvVariable("FAILURE_MODE", "deploy")
      .withExec([build.command, ...build.args], { expand: false })
      .withExec([lint.command, ...lint.args], { expand: false });
    assert.equal(
      await preTest.file("apps/" + managed + "/.phase1-lint").contents(),
      "lint",
    );

    controlStage = "service start";
    const password = randomBytes(24).toString("hex");
    const db = await dag
      .container()
      .from(image)
      .withEnvVariable("POSTGRES_DB", "phase1")
      .withSecretVariable("POSTGRES_PASSWORD", dag.setSecret("phase1-db", password))
      .withExposedPort(5432)
      .asService({ args: ["postgres"], useEntrypoint: true })
      .start();
    try {
      controlStage = "SQL test";
      const url = "postgresql://postgres:" + password + "@phase1-db:5432/phase1";
      const result = await preTest
        .withServiceBinding("phase1-db", db)
        .withSecretVariable(envName, dag.setSecret("phase1-test-url", url))
        .withExec([test.command, ...test.args], { expand: false })
        .file("apps/" + managed + "/.phase1-test")
        .contents();
      assert.equal(result, "42");
    } finally {
      await db.stop().catch(() => {
        controlStage = "service stop";
        throw new Error("PostgreSQL stop failed");
      });
    }
  });
  console.log("Phase 1 control: identical Rush test passed, real SQL returned 42; service stopped.");
}

async function runBaseline() {
  const v = await exec("dagger", ["version"], settings);
  assert.ok(v.stdout.startsWith("dagger " + engine + " "));
  const f = fixture();
  try {
    const pkgPath = "apps/" + managed + "/package.json";
    const pkg = JSON.parse(fs.readFileSync(path.join(f.repo, pkgPath), "utf8"));
    for (const stage of ["build", "lint", "test", "verify"])
      pkg.scripts[stage] += " && node ../../ci/phase1-test-probe.cjs " + stage;
    f.write(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
    f.write("ci/phase1-test-probe.cjs", probe);
    const sha = f.commit();
    const before = fingerprint(f.repo);
    const out = path.join(f.scratch, "planned");
    const call = (...args) =>
      exec("dagger", ["-m", release, "--progress=plain", "call", ...args], {
        ...settings, cwd: f.repo,
      });
    await assert.rejects(
      call(
        "build-and-package-deploy-targets",
        "--repo=.",
        "--ci-plan-file=ci/oci-plan.json",
        "--git-sha=" + sha,
        "--application-image-provider=off",
        "--dry-run=true",
        "export",
        "--path=" + out,
      ),
      (error) => {
        assert.ok(Number.isInteger(error.code) && error.code > 0, "Expected test failure, not a timeout");
        const logs = String(error.stderr) + "\n" + String(error.stdout);
        const marker = "RD_PHASE1_BUILD_LINT_PASSED_BUT_TEST_DATABASE_URL_MISSING";
        assert.ok(logs.includes(marker), "Missing baseline marker: " + marker +
          "; observed infrastructure signals: " +
          (logs.match(/ETARGET|EAI_AGAIN|i\/o timeout|connection refused|failed to load sdk|No space left|not a git repository|failed to fetch|executable file not found|pinned engine|Cannot find module|SDK version mismatch/gi) ?? []).join(", "));
        assert.ok(logs.split("\n").some((line) =>
          line.includes("client-version=" + engine) && line.includes("server-version=" + engine),
        ), "Missing matching handshake during the actual Build/Package call");
        assert.ok(!logs.includes("RD_PHASE1_STAGE_VERIFY_OK"), "Verify ran after failed test");
        return true;
      },
    );
    assert.ok(!fs.existsSync(out), "Failure unexpectedly exported a handoff");
    assert.equal(fingerprint(f.repo), before, "Baseline modified the fixture checkout");
    console.log("Phase 1 baseline: v0.12.0 build/lint succeeded, test refused missing DB URL, no handoff.", sha);

    const control = await exec(
      "dagger",
      ["--silent", "run", process.execPath, script, "--control", f.repo],
      { ...settings, cwd: f.scratch },
    ).catch((error) => {
      const marker = String(error.stderr).match(/^Phase 1 control failed at (toolchain|install\/build\/lint|service start|SQL test|service stop)(?: \([A-Z_ ,]+\))?$/m);
      throw new Error("Independent PostgreSQL control did not pass" +
        (marker ? ": " + marker[0] : ""));
    });
    assert.match(control.stdout, /identical Rush test passed/);
    assert.equal(fingerprint(f.repo), before, "Control modified the fixture checkout");
    console.log(control.stdout.trim());
  } finally {
    f.cleanup();
  }
}

try {
  if (process.argv[2] === "--control" && process.argv.length === 4) {
    await runControl(process.argv[3]);
  } else {
    assert.equal(process.argv.length, 2);
    await runBaseline();
  }
} catch (error) {
  if (process.argv[2] === "--control") {
    const details = String(error?.message);
    const hints = Object.entries({
      APT: /apt-get/,
      NPM_VERSION: /ETARGET/,
      GIT: /not a git repository|dubious ownership/,
      HOME: /HOME|permission denied|EACCES/i,
      MISSING_RECEIPT: /no such file|not found/i,
      SQL: /RD_PHASE1_DATABASE_QUERY_FAILED/,
    }).filter(([, pattern]) => pattern.test(details)).map(([name]) => name);
    console.error("Phase 1 control failed at " + controlStage +
      (hints.length ? " (" + hints.join(", ") + ")" : ""));
    process.exitCode = 1;
  } else {
    // The baseline has no secrets; the independent control has a generated
    // credential. Never dump either child's captured stdout/stderr.
    const message = error.code === "ERR_ASSERTION"
      ? error.message.split("\n")[0]
      : error.message.startsWith("Independent PostgreSQL control did not pass")
        ? error.message
        : "Dagger or fixture process did not complete successfully";
    console.error("Phase 1 reproduction failed:", message);
    process.exitCode = 1;
  }
}
