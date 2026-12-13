import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fixture, root, managed } from "./lib/rush-entrypoint-fixture.mjs";

import { requireCandidateHost } from "./lib/candidate-host.mjs";

requireCandidateHost();
const f = fixture();
const read = (p) => fs.readFileSync(path.join(f.repo, p), "utf8");
const probe = (options) => f.write("probe.json", JSON.stringify(options));
const target = ".dagger/package/targets/control-plane-api.yaml";
try {
  f.write(
    "common/scripts/install-run-rush.js",
    fs.readFileSync(
      path.join(root, "test/fixtures/rush-entrypoint-wrapper.cjs"),
    ),
  );
  const toolchain = read(".dagger/toolchains/rush.yaml");
  f.write(
    ".dagger/toolchains/legacy.yaml",
    fs.readFileSync(path.join(root, "test/fixtures/rush-toolchain.yaml")),
  );
  // The same pinned Node base has UID/GID 0 by default. Report its actual
  // effective IDs over the service binding, from outside the Rush workspace.
  const backingServer = encodeURIComponent(
    'import net from "node:net";net.createServer(s=>s.end(process.geteuid()+":"+process.getegid())).listen(8080,"0.0.0.0")',
  );
  f.write(
    ".dagger/validate/targets/control-plane-api.yaml",
    `name: control-plane-api
services:
  backing:
    image: ${toolchain.match(/^base_image: (.+)$/m)[1]}
    ports: [8080]
    env:
      NODE_OPTIONS: "--import=data:text/javascript,${backingServer}"
steps:
  - name: foreground
    service:
      command: node
      args: [foreground.cjs]
  - name: assert
    command: node
    args: [validate.cjs]
`,
  );
  f.write(
    "foreground.cjs",
    `require("node:fs").writeFileSync("/tmp/foreground-id",process.geteuid()+":"+process.getegid());setInterval(()=>{},1000);`,
  );
  f.write(
    "validate.cjs",
    `const fs=require("node:fs"), assert=require("node:assert/strict");
(async()=>{
  assert.deepEqual([process.geteuid(),process.getegid()],[1001,1002]);
  for(let i=0;i<100 && !fs.existsSync("/tmp/foreground-id");i++) await new Promise(r=>setTimeout(r,50));
  assert.equal(fs.readFileSync("/tmp/foreground-id","utf8"),"1001:1002");
  assert.equal(fs.readFileSync("trace","utf8"),"install\\nchange\\nbuild\\nlint\\ntest\\nverify\\n");
  const s=require("node:net").connect(8080,"backing");
  s.setTimeout(5000,()=>s.destroy(Error("backing service timeout")));
  let id=""; s.on("data",b=>id+=b); s.on("end",()=>assert.equal(id,"0:0"));
})();`,
  );
  f.npmRelease();
  probe({ requirePlan: true, readiness: true });
  const base = f.commit();
  f.git("tag", "deploy/prod/" + managed, base);
  f.write("apps/control-plane-api/src/payload.txt", "changed\n");
  const head = f.commit();
  const sha = "--git-sha=" + head;
  const pr = ["--event-name=pull_request", "--pr-base-sha=" + base];
  assert.deepEqual(JSON.parse(f.call("detect", pr)).validate_targets, [
    managed,
  ]);
  for (const extra of [[], ['--validate-targets-json=["control-plane-api"]']]) {
    assert.equal(
      JSON.parse(f.call("validate", [...pr, ...extra])).status,
      "passed",
    );
  }
  probe({ requirePlan: true });
  assert.equal(
    f
      .call("workflow-needs-scan-evidence", [
        sha,
        "--dry-run=false",
        "--application-image-provider=ghcr",
      ])
      .trim(),
    "true",
  );
  // Missing tags also select every managed target. Prove the active probe
  // actually consults Rush list by making the same target unaffected.
  probe({ unchanged: true });
  f.git("tag", "-f", "deploy/prod/" + managed, head);
  assert.equal(
    f
      .call("workflow-needs-scan-evidence", [
        sha,
        "--dry-run=false",
        "--application-image-provider=ghcr",
      ])
      .trim(),
    "false",
  );
  f.git("tag", "-f", "deploy/prod/" + managed, base);
  probe({ requirePlan: true });
  assert.equal(
    f
      .call("workflow-needs-scan-evidence", [
        "--git-sha=unused",
        "--dry-run=false",
        "--source-mode=invalid",
        "--application-image-provider=off",
      ])
      .trim(),
    "false",
  );
  // A real base tag, not a forced target. A live filesystem Deploy only
  // inspects this disposable archive; no external service or tag credentials.
  const archive =
    "name: control-plane-api\nartifact:\n  kind: rush_deploy_archive\n  project: control-plane-api\n  scenario: control-plane-api\n  output: common/deploy/control-plane-api\n";
  f.write(target, archive);
  const deploy = ".dagger/deploy/targets/control-plane-api.yaml";
  f.write(
    deploy,
    read(deploy).replace(
      "    files:",
      "    dirs: [common/deploy/control-plane-api]\n    files:",
    ),
  );
  f.write(
    "deploy/consume-image.sh",
    `#!/bin/bash
set -eu
test "$(id -u):$(id -g)" = 0:0
test "$(cat "$ARTIFACT_PATH/identity")" = 1001:1002
echo RD_SEPARATE_DEPLOY_OK
`,
  );
  const workflow = JSON.parse(f.call("workflow", [sha, "--dry-run=false"]));
  assert.match(JSON.stringify(workflow), /RD_SEPARATE_DEPLOY_OK/);
  const plan = "--ci-plan-file=" + path.join(f.repo, "ci/oci-plan.json");
  for (const [command, mutation, expected] of [
    ["package-deploy-targets", false, "install\ndeploy\n"],
    [
      "build-and-package-deploy-targets",
      true,
      "install\nbuild\nlint\ntest\nverify\ninstall\ndeploy\n",
    ],
  ]) {
    probe({ mutate: mutation });
    f.call(command, [plan, "--dry-run=true", sha], command);
    const dir = path.join(f.scratch, command);
    assert.equal(fs.readFileSync(path.join(dir, "trace"), "utf8"), expected);
    assert.equal(
      f.cmd("tar", [
        "-xOzf",
        path.join(dir, "deploy-target-control-plane-api.tgz"),
        "control-plane-api/identity",
      ]),
      "1001:1002\n",
    );
    if (mutation)
      assert.equal(
        fs.readlinkSync(path.join(dir, ".dagger/toolchains/rush.yaml")),
        "legacy.yaml",
      );
  }
  for (const [kind, metadata] of [
    [
      "directory",
      "name: control-plane-api\nartifact: {kind: directory, path: apps/control-plane-api}\n",
    ],
    [
      "oci",
      fs.readFileSync(
        path.join(root, "examples/oci-application-image-rush-repo", target),
        "utf8",
      ),
    ],
  ]) {
    f.write(target, metadata);
    f.call("package-deploy-targets", [plan, sha, "--dry-run=true"], kind);
    assert.ok(!fs.existsSync(path.join(f.scratch, kind, "trace")));
  }
  // Mixed selection: one new install for the entire archive + OCI batch.
  const second = "archive-worker";
  const rush = JSON.parse(read("rush.json"));
  rush.projects.push({ packageName: second, projectFolder: "apps/" + second });
  f.write("rush.json", JSON.stringify(rush));
  f.write(
    "apps/" + second + "/package.json",
    JSON.stringify({ name: second, version: "1.0.0" }),
  );
  f.write(
    ".dagger/package/targets/" + second + ".yaml",
    archive.replaceAll(managed, second),
  );
  f.write(
    ".dagger/deploy/targets/" + second + ".yaml",
    read(deploy).replaceAll(managed, second),
  );
  f.write(
    ".dagger/deploy/services-mesh.yaml",
    read(".dagger/deploy/services-mesh.yaml") +
      "  archive-worker: {deploy_after: []}\n",
  );
  const mixed = JSON.parse(read("ci/oci-plan.json"));
  mixed.deploy_targets.push(second);
  f.write("ci/mixed.json", JSON.stringify(mixed));
  probe({});
  f.call(
    "package-deploy-targets",
    [
      "--ci-plan-file=" + path.join(f.repo, "ci/mixed.json"),
      sha,
      "--dry-run=true",
    ],
    "mixed",
  );
  const out = path.join(f.scratch, "mixed");
  assert.equal(
    fs.readFileSync(path.join(out, "trace"), "utf8"),
    "install\ndeploy\n",
  );
  const artifacts = JSON.parse(
    fs.readFileSync(path.join(out, ".dagger/runtime/package-manifest.json")),
  ).artifacts;
  assert.equal(artifacts[managed].kind, "oci_image");
  assert.equal(artifacts[second].kind, "archive");
  // Mesh-free release: full all-project lifecycle then actual publish wrapper
  // in preview mode. The sibling live harness exercises the secret-bearing path.
  for (const name of ["deploy", "package", "validate"]) {
    fs.rmSync(path.join(f.repo, ".dagger", name), { recursive: true });
  }
  probe({});
  assert.equal(
    JSON.parse(f.call("release-packages", ["--dry-run=true"])).release_target,
    "npm",
  );
  probe({ requirePlan: true });
  const npm = JSON.parse(
    f.call("workflow", [
      sha,
      '--release-targets-json=["npm"]',
      "--dry-run=true",
    ]),
  );
  assert.equal(npm.release_packages.release_target, "npm");
  assert.equal(npm.deploy.skipped, true);
  console.log("Rush entrypoint and handoff controls passed.");
} finally {
  f.cleanup();
}
