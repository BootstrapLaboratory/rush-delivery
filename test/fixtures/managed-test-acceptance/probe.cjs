// Project-side control shared by all synthetic packages. No credentials in receipts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const [stage, name] = process.argv.slice(2);
const vars = [
  "CONTROL_PLANE_TEST_DATABASE_URL",
  "DATABASE_URL",
  "GITLAB_TRACKER_ADAPTER_DATABASE_URL",
  "GITLAB_REPOSITORY_ADAPTER_DATABASE_URL",
  "CONTROL_PLANE_TEST_REDIS_URL",
];
const marker = "rd-phase6-private";
assert.deepEqual(
  [process.getuid(), process.getgid()],
  JSON.parse(fs.readFileSync("/workspace/ci/identity.json")),
);
for (const key of [
  "RD_OCI_GHCR_TOKEN",
  "RD_OCI_COSIGN_PRIVATE_KEY",
  "RD_OCI_COSIGN_PASSWORD",
  "DEPLOY_CANARY",
  "POSTGRES_PASSWORD",
])
  assert(!Object.hasOwn(process.env, key));
assert(!fs.existsSync("/diagnostics.sock"));
const privatePaths = [
  path.join(process.env.HOME, marker),
  path.join(process.env.HOME, ".cache", marker),
  "/tmp/" + marker,
  "/workspace/ci/" + marker + "-write",
];
if (stage === "test" && fs.existsSync("/workspace/ci/profile-required")) {
  for (const key of vars) assert(process.env[key]);
  assert(process.env.RD_TEST_INVOCATION);
  assert(!process.env.DAGGER_SESSION_TOKEN && !process.env.DAGGER_SESSION_PORT);
  for (const p of privatePaths) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, marker);
  }
} else {
  for (const key of [...vars, "RD_TEST_INVOCATION", "DOCKER_HOST"])
    assert(!Object.hasOwn(process.env, key));
  assert(!fs.existsSync("/run/rush-delivery-test-engine.sock"));
  for (const p of privatePaths) assert(!fs.existsSync(p));
}
if (stage !== "test") {
  const dir = "/workspace/ci/observed/" + stage;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), stage);
}
