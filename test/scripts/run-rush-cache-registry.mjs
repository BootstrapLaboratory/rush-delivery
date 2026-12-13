// Local qualification only: temporary, authenticated registry on the explicit
// pinned engine's loopback. Nothing is exposed on a host port or sent to GHCR.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
assert.equal(
  process.env.DAGGER_LEAVE_OLD_ENGINE,
  "true",
  "Protect other engines",
);
assert.ok(
  [
    "_EXPERIMENTAL_DAGGER_RUNNER_HOST",
    "DAGGER_SESSION_PORT",
    "DAGGER_SESSION_TOKEN",
  ].every((key) => !Object.hasOwn(process.env, key)),
  "Unexpected inherited session or legacy runner override",
);
const endpoint = /^container\+docker:\/\/(rd-beta32-[A-Za-z0-9-]+)$/.exec(
  process.env.DAGGER_ENGINE ?? "",
);
assert.ok(
  endpoint,
  "Select a job-owned beta.32 engine before running the cache fixture",
);
const engine = endpoint[1];
assert.equal(
  execFileSync("docker", ["inspect", "--format", "{{.Config.Image}}", engine], {
    encoding: "utf8",
  }).trim(),
  "registry.dagger.io/engine@sha256:69a81f87f91fcf185f04500a6b3509dd00a5a6d0728c85032ee3edcfd9c380a0",
);
assert.equal(
  execFileSync("dagger", ["-M", "--silent", "-c", "version"], {
    encoding: "utf8",
  }).trim(),
  "v1.0.0-beta.32+1a5c6d85",
);
const image = "registry:2.8.3";
const id = randomBytes(10).toString("hex");
const scratch = mkdtempSync(path.join(tmpdir(), "rd-uid-cache-"));
const port = 35000 + (randomBytes(2).readUInt16BE() % 20000);
const address = "127.0.0.1:" + port;
const user = "fixture";
const password = randomBytes(20).toString("hex");
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", timeout: 120000 }).trim();
let container;
try {
  // Keep incidental toolchain/inspection pins outside the framework lock.
  // Reuse ONE workspace: fresh workspaces per step would mask stale pins.
  execFileSync("git", ["init", "-q", scratch]);
  const hash = execFileSync(
    "perl",
    [
      "-e",
      "chomp(my $p=<STDIN>); print crypt($p,q{$2b$05$GZSWp6obKP/3kTkMAjI72e});",
    ],
    { input: password + "\n", encoding: "utf8" },
  );
  assert.match(hash, /^\$2b\$05\$.{53}$/);
  const auth = path.join(scratch, "htpasswd");
  writeFileSync(auth, user + ":" + hash + "\n", { mode: 0o600 });
  // Use cp instead of a host bind mount: a devcontainer can share a Docker
  // daemon without sharing its filesystem. Registry data is disposable.
  container = docker(
    "create",
    "--name",
    "rd-uid-cache-" + id,
    "--network",
    "container:" + engine,
    "-e",
    "REGISTRY_HTTP_ADDR=" + address,
    "-e",
    "REGISTRY_AUTH=htpasswd",
    "-e",
    "REGISTRY_AUTH_HTPASSWD_REALM=fixture",
    "-e",
    "REGISTRY_AUTH_HTPASSWD_PATH=/fixture-auth",
    image,
  );
  docker("cp", auth, container + ":/fixture-auth");
  docker("start", container);
  const env = {
    ...process.env,
    RD_CACHE_FIXTURE_ADDRESS: address,
    RD_CACHE_FIXTURE_NAMESPACE: "fixture/" + id,
    RD_CACHE_FIXTURE_TOKEN: password,
  };
  function run(step) {
    execFileSync(
      "dagger",
      [
        "-W",
        scratch,
        "-M",
        "--silent",
        "run",
        "node",
        "test/scripts/lib/rush-cache-registry-step.mjs",
        step,
      ],
      { cwd: root, env, stdio: "inherit", timeout: 360000 },
    );
  }
  // Each operation starts a NEW engine session to re-resolve the mutable tag.
  const steps = [
    "negative-reads",
    "off",
    "legacy",
    "a-miss-ro",
    "a-cold",
    "a-warm",
    "a-ro",
    "b-cold",
    "a-again",
    "rollback",
    "denied",
    "real-install",
    "inspect",
  ];
  const selected = process.argv[2];
  assert.ok(
    !selected ||
      ["real-install", "denied", "negative-reads"].includes(selected),
  );
  for (const step of selected ? [selected] : steps) run(step);
  console.log("Local Rush registry qualification passed.");
} finally {
  if (container) docker("rm", "-fv", container);
  rmSync(scratch, { recursive: true, force: true });
}
