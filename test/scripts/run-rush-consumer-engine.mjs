import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  consumerCliEnv,
  prepareConsumer,
  fingerprint,
  dependency,
  stages,
} from "./lib/rush-consumer-fixture.mjs";
import { runLockMatrix } from "./lib/consumer-lock-matrix.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const mode = process.argv[2] ?? "smoke";
assert.ok(
  ["smoke", "local", "git", "release", "locks", "locks-diagnostic"].includes(
    mode,
  ),
);
if (mode.startsWith("locks")) {
  assert.equal(process.env.DAGGER_LEAVE_OLD_ENGINE, "true");
  assert.match(
    process.env.DAGGER_ENGINE ?? "",
    /^container\+docker:\/\/rd-beta32-[a-zA-Z0-9-]+$/,
  );
  if (mode === "locks")
    assert.ok(
      process.getuid() > 0,
      "Qualification requires a non-root CLI host",
    );
  console.log("Lock matrix:", mode, "CLI host UID:", process.getuid());
}
let moduleRef = root;
if (mode === "release") {
  const { RELEASE_SMOKE_REF: ref, RELEASE_SMOKE_EXPECTED_SHA: expected } =
    process.env;
  const git = (...args) =>
    execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  assert.ok(expected && /^[a-f0-9]{40}$/.test(expected));
  assert.ok(ref && (ref === expected || /^v[0-9]+\.[0-9]+\.[0-9]+$/.test(ref)));
  assert.equal(git("rev-parse", "HEAD"), expected);
  if (ref !== expected)
    assert.equal(
      git("rev-parse", "--verify", `refs/tags/${ref}^{commit}`),
      expected,
    );
  moduleRef = `github.com/BootstrapLaboratory/rush-delivery@${ref}`;
}
const exec = promisify(execFile);
const engine = "v1.0.0-beta.32";
const env = { ...process.env, DAGGER_NO_NAG: "1", NO_COLOR: "1" };
const settings = {
  env,
  timeout: 300000,
  killSignal: "SIGKILL",
  maxBuffer: 8 * 1024 * 1024,
};
try {
  const { stdout: version } = await exec("dagger", ["version"], settings);
  assert.ok(
    version
      .split("\n")
      .some(
        (line) => line.trim().split(/\s+/).join(" ") === "version: " + engine,
      ),
    "Unexpected Dagger CLI version",
  );
  const ping = await exec(
    "dagger",
    ["-m", moduleRef, "--progress=plain", "call", "ping"],
    settings,
  );
  assert.equal(ping.stdout.trim(), "rush-delivery ready");
  assert.ok(
    ping.stderr
      .split("\n")
      .some(
        (l) =>
          l.includes("client-version=" + engine) &&
          l.trimEnd().endsWith("server-version=" + engine + "+1a5c6d85"),
      ),
    "Pinned CLI/engine handshake missing",
  );
} catch (error) {
  if (process.env.CI !== "true" && typeof error.stderr === "string")
    console.error(error.stderr.slice(-5000));
  throw new Error(
    "Rush consumer failed: pinned engine handshake and module ping",
  );
}
console.log("Rush consumer CLI/engine:", engine);

function assertOutput(f, dir, target, python) {
  const identity = f.ids.join(":");
  function read(name) {
    return fs.readFileSync(path.join(dir, name), "utf8");
  }
  assert.equal(
    read("identity.log"),
    ["pre-install", "post-install"]
      .map((s) => s + " " + identity + "\n")
      .join(""),
  );
  for (const project of [target, dependency]) {
    const app = "apps/" + project;
    assert.equal(
      read(app + "/identity.log"),
      stages.map((s) => s + " " + identity + "\n").join(""),
    );
    assert.equal(
      read(app + "/dist/payload.txt"),
      read(app + "/src/payload.txt"),
    );
    if (python)
      assert.equal(read(app + "/python-identity.log"), identity + "\n");
  }
  const other =
    target === "matrix-worker" ? "control-plane-api" : "matrix-worker";
  assert.ok(!fs.existsSync(path.join(dir, "apps", other, "dist")));
  assert.ok(!fs.existsSync(path.join(dir, ".dagger/runtime/evidence")));
}
async function local(id, managed = false) {
  const f = prepareConsumer(id);
  const target = managed ? "control-plane-api" : "matrix-worker";
  // This smoke covers an immutable consumer checkout. Lock creation in the
  // default workspace and verification of seeded copies are tested in locks.
  const workspace = path.join(f.scratch, "external workspace");
  fs.mkdirSync(workspace);
  execFileSync("git", ["init", "-q", workspace]);
  const before = fingerprint(f.repo);
  const out = path.join(f.scratch, "planned");
  let step = "metadata";
  async function call(...args) {
    return exec(
      "dagger",
      ["-W", workspace, "-m", moduleRef, "--progress=plain", "call", ...args],
      {
        ...settings,
        env: consumerCliEnv(settings.env),
        cwd: f.repo,
      },
    );
  }
  try {
    const { stdout } = await call("validate-metadata-contract", "--repo=.");
    const metadata = JSON.parse(stdout);
    assert.deepEqual(metadata.deploy_targets, ["control-plane-api"]);
    assert.ok(metadata.package_targets.includes("matrix-worker"));
    step = "build and package";
    const options = [
      ...(managed
        ? [
            "build-and-package-deploy-targets",
            "--ci-plan-file=ci/oci-plan.json",
          ]
        : [
            "build-and-package-oci-artifacts",
            '--targets-json=["matrix-worker"]',
          ]),
      "--repo=.",
      "--git-sha=" + f.sha,
      "--application-image-provider=off",
      "--dry-run=true",
      "export",
      "--path=" + out,
    ];
    if (id === "v1") {
      await assert.rejects(call(...options), (e) =>
        String(e.stderr).includes("RD_PYTHON_TEMP_REFUSED_ROOT"),
      );
      assert.ok(!fs.existsSync(out));
      console.log(
        "Candidate v1 preserved root; Python rejected it at test, without an export:",
        f.sha,
      );
      return;
    }
    const result = await call(...options);
    step = "verify handoff";
    f.cmd(process.execPath, [
      path.join(root, "test/scripts/verify-oci-example-dry-run.mjs"),
      out,
      f.sha,
      target,
    ]);
    assertOutput(f, out, target, !managed && id !== "absent");
    assert.doesNotMatch(
      result.stderr,
      /OCI publication boundary crossed|\[deploy-release\]|\[image-preparation\]/,
    );
  } catch (error) {
    // The smoke uses only disposable source and provider off. CI reports
    // fixed stage summaries, not arbitrary command output.
    if (process.env.CI !== "true" && typeof error.stderr === "string")
      console.error(error.stderr.slice(-5000));
    throw new Error(
      `Rush consumer failed: ${id} ${managed ? "managed" : "explicit"} at ${step}`,
      { cause: process.env.CI === "true" ? undefined : error },
    );
  } finally {
    try {
      assert.equal(
        fingerprint(f.repo),
        before,
        "Host source contents/modes/ownership changed",
      );
    } finally {
      f.cleanup();
    }
  }
  console.log("Rush consumer passed:", id, target, f.ids.join(":"), f.sha);
}
if (mode === "smoke" || mode === "release") await local("fresh");
if (mode.startsWith("locks"))
  await runLockMatrix({ moduleRef, settings, assertOutput });
if (mode === "local") {
  // Distinct concurrent client sessions and workspaces, sharing only engine caches.
  const both = await Promise.allSettled([local("fresh"), local("existing")]);
  for (const result of both)
    if (result.status === "rejected") throw result.reason;
  await local("v1");
  await local("absent", true);
}
if (mode === "git") {
  await exec(
    "dagger",
    [
      "--silent",
      "run",
      process.execPath,
      path.join(root, "test/scripts/lib/rush-consumer-git.mjs"),
    ],
    { ...settings },
  ).then((result) => console.log(result.stdout.trim()));
}
