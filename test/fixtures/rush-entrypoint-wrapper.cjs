// Synthetic consumer wrapper. Assert inside the process, never from host stat.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const args = process.argv.slice(2);
const [stage] = args;
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
assert.deepEqual([process.geteuid(), process.getegid()], [1001, 1002]);
assert.equal(git("rev-parse", "--show-toplevel"), "/workspace");
const trace = () =>
  fs.existsSync("trace")
    ? fs.readFileSync("trace", "utf8").trim().split("\n")
    : [];
const planPath = ".dagger/runtime/ci-plan.json";
const { requirePlan, mutate, release, readiness, unchanged } = JSON.parse(
  fs.readFileSync("probe.json"),
);
if (stage !== "publish") {
  for (const name of [
    "RD_GIT_TOKEN",
    "NPM_TOKEN",
    "GIT_ASKPASS",
    "FIXTURE_TOKEN",
  ]) {
    assert.ok(
      process.env[name] === undefined,
      "release credential projected before publish",
    );
  }
}
if (stage === "list") {
  assert.deepEqual(args.slice(1, 3), ["--json", "--from"]);
  const base = args[3].replace(/^git:/, "");
  const diff = git("diff", "--name-only", base, "HEAD");
  assert.equal(diff, unchanged ? "" : "apps/control-plane-api/src/payload.txt");
  assert.deepEqual(trace(), []);
  console.log(
    JSON.stringify({
      projects: unchanged ? [] : [{ name: "control-plane-api" }],
    }),
  );
  return;
}
if (requirePlan) {
  for (const p of [".dagger/runtime", planPath]) {
    const stat = fs.statSync(p);
    assert.deepEqual([stat.uid, stat.gid], [1001, 1002]);
    fs.accessSync(p, fs.constants.W_OK);
  }
}
if (stage === "change") {
  assert.deepEqual(args, ["change", "--verify", "--target-branch", "main"]);
  assert.deepEqual(trace(), ["install"]);
}
if (stage === "verify") {
  assert.deepEqual(trace(), [
    "install",
    ...(readiness ? ["change"] : []),
    "build",
    "lint",
    "test",
  ]);
  if (mutate) {
    fs.unlinkSync(".dagger/toolchains/rush.yaml");
    // Replace v2 by an alias to valid v1. A re-read would switch to legacy.
    fs.symlinkSync("legacy.yaml", ".dagger/toolchains/rush.yaml");
  }
}
if (stage === "deploy") {
  const output = args[args.indexOf("-t") + 1];
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(output + "/identity", "1001:1002\n");
}
if (stage === "publish") {
  assert.deepEqual(trace(), ["install", "build", "lint", "test", "verify"]);
  assert.equal(args.includes("--publish"), release === "live");
  if (release === "live") {
    assert.equal(args[args.indexOf("--registry") + 1], "https://npm.invalid/");
    assert.equal(git("config", "--local", "user.name"), "rush-delivery");
    assert.equal(
      git("rev-parse", "--abbrev-ref", "main@{upstream}"),
      "origin/main",
    );
    const helper = fs.statSync(process.env.GIT_ASKPASS);
    assert.deepEqual(
      [helper.uid, helper.gid, helper.mode & 0o777],
      [1001, 1002, 0o500],
    );
    // Exercise Git's credential protocol, not a string match against the script.
    const reply = execFileSync(
      "git",
      ["-c", "credential.helper=", "credential", "fill"],
      {
        input: "protocol=https\nhost=git.invalid\n\n",
        encoding: "utf8",
      },
    );
    const ok =
      reply.includes("password=" + process.env.RD_GIT_TOKEN + "\n") &&
      reply.includes("username=fixture-user\n") &&
      process.env.NPM_TOKEN?.length > 20;
    assert.ok(ok, "private credential handoff failed"); // never print credentials
    // Neither credential may be written by framework Git setup.
    for (const dir of ["/workspace", process.env.HOME]) {
      const { spawnSync } = require("node:child_process");
      for (const value of [process.env.NPM_TOKEN, process.env.RD_GIT_TOKEN]) {
        const scan = spawnSync("grep", ["-rFql", "-f", "-", "--", dir], {
          input: value + "\n",
          stdio: ["pipe", "ignore", "ignore"],
        });
        assert.equal(
          scan.status,
          1,
          "credential found on disk or inspection failed",
        );
      }
    }
  }
}
fs.appendFileSync("trace", stage + "\n");
