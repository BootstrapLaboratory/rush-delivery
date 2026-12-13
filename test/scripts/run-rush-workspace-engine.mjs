import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { requireCandidateHost } from "./lib/candidate-host.mjs";

requireCandidateHost();
const root = fileURLToPath(new URL("../../", import.meta.url));
const mode = process.argv[2];
const validation = mode === "validation-home-conflict";
assert.ok(
  validation ||
    ["fresh", "existing", "collision", "home-conflict"].includes(mode),
);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rd-rush-workspace-"));
const repo = path.join(scratch, "consumer");
const uid = mode === "existing" || mode === "collision" ? 1000 : 1001;
const gid = mode === "existing" ? 1000 : 1002;
const home = uid === 1000 ? "/home/node" : "/home/rd-rush-1001";
try {
  fs.cpSync(path.join(root, "examples/oci-application-image-rush-repo"), repo, {
    recursive: true,
    filter: (p) => !["node_modules", "temp", "dist"].includes(path.basename(p)),
  });
  fs.mkdirSync(path.join(repo, ".dagger/toolchains"), { recursive: true });
  const yaml = fs.readFileSync(
    path.join(root, "test/fixtures/rush-toolchain-run-as.yaml"),
    "utf8",
  );
  fs.writeFileSync(
    path.join(repo, ".dagger/toolchains/rush.yaml"),
    yaml
      .replace("uid: 1001", "uid: " + uid)
      .replace("gid: 1002", "gid: " + gid),
  );
  fs.copyFileSync(
    path.join(root, "test/fixtures/rush-workspace-probe.cjs"),
    path.join(repo, "common/scripts/install-run-rush.js"),
  );
  fs.writeFileSync(
    path.join(repo, "expected.json"),
    JSON.stringify({ uid, gid, home }),
  );
  fs.symlinkSync("/etc/passwd", path.join(repo, "system-file-link"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  if (validation) {
    fs.mkdirSync(path.join(repo, ".dagger/validate/targets"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(repo, ".dagger/validate/targets/control-plane-api.yaml"),
      "name: control-plane-api\nsteps:\n  - name: check\n    command: 'true'\n    env: {HOME: /bad-home}\n",
    );
  } else
    fs.appendFileSync(
      path.join(repo, ".dagger/package/targets/control-plane-api.yaml"),
      "\nbuild:\n  pass_env: [HOME]\n  dry_run_defaults:\n    HOME: " +
        (mode === "home-conflict" ? "/root" : home) +
        "\n",
    );
  const out = path.join(scratch, "result");
  const run = () =>
    execFileSync(
      "dagger",
      [
        "--silent",
        "-m",
        root,
        "call",
        ...(validation
          ? [
              "validate",
              "--repo=" + repo,
              "--event-name=push",
              '--validate-targets-json=["control-plane-api"]',
            ]
          : [
              "build-deploy-targets",
              "--repo=" + repo,
              "--ci-plan-file=" + path.join(repo, "ci/oci-plan.json"),
              "--dry-run=true",
              "export",
              "--path=" + out,
            ]),
      ],
      {
        cwd: repo,
        encoding: "utf8",
        timeout: 360000,
        env: { ...process.env, DAGGER_NO_NAG: "1" },
      },
    );
  if (validation || mode === "collision" || mode === "home-conflict") {
    assert.throws(run, (error) =>
      String(error.stderr).includes(
        mode === "collision"
          ? "existing account has incompatible group memberships"
          : "conflicting HOME projection",
      ),
    );
    assert.ok(!fs.existsSync(out));
  } else {
    run();
    assert.equal(
      fs.readFileSync(path.join(out, "execution.log"), "utf8"),
      "install\nbuild\nlint\ntest\nverify\n",
    );
    assert.ok(!fs.existsSync(path.join(repo, "execution.log")));
  }
  console.log("Rush workspace engine control passed:", mode);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
