import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const root = path.resolve(import.meta.dirname, "..");
const scripts = path.join(root, "test/scripts");
const sha = "a".repeat(40);
const digest = "sha256:" + "b".repeat(64);
const managed = "matrix-worker",
  customer = "control-plane-api";
test("registered GHCR namespace is run-bound; inventory, denial and recovery are fail-closed", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "rd-acceptance-registry-"));
  try {
    const env = {
      PATH: tmp + ":" + process.env.PATH,
      RUNNER_TEMP: tmp,
      GITHUB_RUN_ID: "1",
      GITHUB_RUN_ATTEMPT: "2",
      GITHUB_SHA: sha,
      GITHUB_REPOSITORY: "BootstrapLaboratory/rush-delivery",
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_TOKEN: "fixture-only",
    };
    const run = (args: string[], overrides = {}) =>
      spawnSync(
        process.execPath,
        [path.join(scripts, "package-only-registry.mjs"), ...args],
        { env: { ...env, ...overrides }, encoding: "utf8" },
      );
    const prefix = run(["prefix"]).stdout.trim();
    assert.match(
      prefix,
      /^bootstraplaboratory\/rush-delivery-package-only-[0-9a-f]{32}$/,
    );
    for (const override of [
      { GITHUB_RUN_ATTEMPT: "3" },
      { GITHUB_SHA: "c".repeat(40) },
    ])
      assert.notEqual(run(["prefix"], override).stdout.trim(), prefix);
    for (const override of [
      { GITHUB_EVENT_NAME: "pull_request" },
      { GITHUB_REPOSITORY: "some/fork" },
    ])
      assert.notEqual(run(["prefix"], override).status, 0);
    // The stub fails any unexpected endpoint or credential. No real network.
    writeFileSync(
      path.join(tmp, "gh"),
      `#!/usr/bin/env node
const fs=require("node:fs"), p=require("node:path"), tmp=__dirname;
const args=process.argv.slice(2),method=args[args.indexOf("--method")+1],endpoint=args.at(-1);
const base=${JSON.stringify("/orgs/bootstraplaboratory/packages/container/" + prefix.split("/")[1] + "%2F")};
if(process.env.GH_TOKEN!=="fixture-only"||args[args.indexOf("--hostname")+1]!=="github.com"||!endpoint.startsWith(base))process.exit(2);
const [target,versions]=endpoint.slice(base.length).split("/");
if(!["control-plane-api","matrix-worker"].includes(target)) process.exit(2);
const file=p.join(tmp,target+".json");
function respond(status,body) {console.log("HTTP/2.0 "+status+" response\\r\\n\\r\\n"+JSON.stringify(body));process.exit(status<300?0:1);}
if(fs.existsSync(p.join(tmp,"deny")))respond(403,"private details");
const delayed=p.join(tmp,"hide-once-"+target);
if(method==="GET"&&fs.existsSync(delayed)){fs.unlinkSync(delayed);respond(404,"private details");}
if(!fs.existsSync(file))respond(404,"private details");
if(method==="DELETE"){fs.appendFileSync(p.join(tmp,"deletes"),target+"\\n");fs.unlinkSync(file);respond(204,{});}
if(method!=="GET")process.exit(2);
respond(200,versions?JSON.parse(fs.readFileSync(file)):{visibility:"private"});
`,
      { mode: 0o700 },
    );
    const ok = (args: string[]) => {
      const r = run(args);
      assert.equal(r.status, 0, r.stderr);
    };
    const bad = (args: string[]) => {
      const r = run(args);
      assert.notEqual(r.status, 0);
      assert.doesNotMatch(r.stderr + r.stdout, /fixture-only|private details/);
    };
    const record = path.join(tmp, "rush-delivery-package-only-namespace.txt");
    const deny = path.join(tmp, "deny");
    writeFileSync(deny, "");
    bad(["register"]);
    rmSync(deny);
    ok(["register"]);
    const registered = readFileSync(record, "utf8");
    writeFileSync(record, registered.replace("matrix-worker", "another"));
    bad(["recover"]);
    writeFileSync(record, registered);
    const versions = [
      `sha-${sha}`,
      `sha256-${digest.slice(7)}.sig`,
      `sha256-${digest.slice(7)}.att`,
    ].map((tag, i) => ({
      name: i === 0 ? digest : "sha256:" + String(i).repeat(64),
      id: i + 1,
      metadata: { container: { tags: [tag] } },
    }));
    function publish(target: string) {
      const out = path.join(tmp, target);
      mkdirSync(path.join(out, ".dagger/runtime"), { recursive: true });
      const repository = "ghcr.io/" + prefix + "/" + target;
      writeFileSync(
        path.join(out, ".dagger/runtime/package-manifest.json"),
        JSON.stringify({
          schema_version: "rush-delivery-package-manifest/v2",
          artifacts: {
            [target]: {
              repository,
              image: target,
              status: "published",
              kind: "oci_image",
              source_revision: sha,
              digest,
              reference: repository + "@" + digest,
            },
          },
        }),
      );
      writeFileSync(path.join(tmp, target + ".json"), JSON.stringify(versions));
      return out;
    }
    const m = publish(managed);
    ok(["managed", m, tmp]);
    const c = publish(customer);
    ok(["customer", c, tmp]);
    ok(["unchanged", c, tmp]);
    writeFileSync(
      path.join(tmp, managed + ".json"),
      JSON.stringify([...versions, { ...versions[2], id: 5 }]),
    );
    bad(["unchanged", c, tmp]);
    // The first GET is a transient 404 after publication. It cannot
    // substitute for a DELETE followed by stable absence.
    writeFileSync(path.join(tmp, "hide-once-" + customer), "");
    ok(["recover"]);
    ok(["recover"]);
    assert.equal(
      readFileSync(path.join(tmp, "deletes"), "utf8"),
      managed + "\n" + customer + "\n",
    );
    // Interrupt the real shell orchestrator after a simulated managed push
    // and before export. The EXIT trap must remove the package; the hosted
    // always() step can repeat the same recovery without a second deletion.
    rmSync(record);
    writeFileSync(
      path.join(tmp, "git"),
      '#!/bin/sh\nprintf "%s\\n" "$GITHUB_SHA"\n',
      { mode: 0o700 },
    );
    writeFileSync(path.join(tmp, "curl"), "#!/bin/sh\nprintf 200\n", {
      mode: 0o700,
    });
    writeFileSync(
      path.join(tmp, "dagger"),
      `#!/usr/bin/env bash
set -eu
[[ -z \${GITHUB_TOKEN+x} ]]
if [[ $* == *generate-key-pair* ]]; then
  keydir="\${*: -1}"; keydir="\${keydir##* export }"; keydir="\${keydir:1:-1}"
  printf 'fixture-private-key\\n' >"$keydir/cosign.key"
  printf 'fixture-public-key\\n' >"$keydir/cosign.pub"
  exit 0
fi
[[ $* == *build-and-package-deploy-targets* && -S "\${RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET}" &&
   -f "$RUNNER_TEMP/rush-delivery-package-only-namespace.txt" ]]
printf '[]' >"$RUNNER_TEMP/matrix-worker.json"
printf 'OCI publication interrupted\\n' >&2
exit 19
`,
      { mode: 0o700 },
    );
    const diag = path.join(tmp, "rush-delivery-oci-acceptance-diagnostic.txt");
    const runHarness = (extra = {}) =>
      spawnSync(
        "bash",
        [path.join(scripts, "run-oci-acceptance.sh"), "--package-only"],
        {
          env: {
            ...env,
            DAGGER_ENGINE: "container+docker://rd-beta32-fixture",
            DAGGER_LEAVE_OLD_ENGINE: "true",
            GITHUB_ACTOR: "fixture-operator",
            TMPDIR: tmp,
            OCI_ACCEPTANCE_DIAGNOSTIC_PATH: diag,
            ...extra,
          },
          encoding: "utf8",
        },
      );
    assert.notEqual(
      runHarness({ OCI_ACCEPTANCE_REGISTRY: "untrusted.example" }).status,
      0,
    );
    const interrupted = runHarness();
    assert.equal(interrupted.status, 19, interrupted.stderr);
    assert.doesNotMatch(
      interrupted.stderr + interrupted.stdout,
      /fixture-only|fixture-private-key/,
    );
    assert.match(readFileSync(diag, "utf8"), /^cleanup_state=succeeded$/m);
    ok(["recover"]);
    assert.equal(
      readFileSync(path.join(tmp, "deletes"), "utf8"),
      managed + "\n" + customer + "\n" + managed + "\n",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("published Deploy refusal requires the precise error, no wave and no tag", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "rd-deploy-refusal-"));
  try {
    mkdirSync(path.join(tmp, ".dagger/runtime"), { recursive: true });
    writeFileSync(
      path.join(tmp, ".dagger/runtime/package-manifest.json"),
      "{}",
    );
    writeFileSync(
      path.join(tmp, "dagger"),
      '#!/bin/sh\nprintf "%s\\n" "$MESSAGE" >&2\nexit "$RETURN_CODE"\n',
      { mode: 0o700 },
    );
    const message =
      'Unknown release target "control-plane-api" in services mesh.';
    for (const [code, output, ok] of [
      [1, message, true],
      [1, "network failed", false],
      [124, message, false],
      [0, message, false],
      [1, message + "\n[deploy-release] wave 1", false],
      [1, message + "\n[deploy-release] update deploy tag x", false],
    ] as const) {
      const result = spawnSync(
        "bash",
        [
          path.join(scripts, "assert-package-only-deploy-refusal.sh"),
          root,
          tmp,
          sha,
          customer,
          path.join(tmp, "capture"),
        ],
        {
          env: {
            PATH: tmp + ":" + process.env.PATH,
            MESSAGE: output,
            RETURN_CODE: String(code),
          },
        },
      );
      assert.equal(result.status === 0, ok);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("mixed fixture and workflows keep live writes isolated from release smoke", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "rd-mixed-overlay-"));
  try {
    const example = path.join(root, "examples/oci-application-image-rush-repo");
    // Exclude local Rush outputs: never copy a developer's ignored files.
    const tar = execFileSync("tar", [
      "--exclude=node_modules",
      "--exclude=temp",
      "--exclude=.rush",
      "--exclude=dist",
      "--exclude=rush-logs",
      "--exclude=runtime",
      "-C",
      example,
      "-cf",
      "-",
      ".",
    ]);
    execFileSync("tar", ["-C", tmp, "-xf", "-"], { input: tar });
    execFileSync(process.execPath, [
      path.join(scripts, "build-oci-v081-matrix-fixture.mjs"),
      "mixed-package-only-acceptance",
      tmp,
    ]);
    const read = (p: string) => readFileSync(path.join(tmp, p), "utf8");
    assert.deepEqual(
      Object.keys(parse(read(".dagger/deploy/services-mesh.yaml")).services),
      [managed],
    );
    assert.equal(
      parse(read(".dagger/package/targets/control-plane-api.yaml")).delivery,
      "package_only",
    );
    assert.equal(
      parse(read(".dagger/package/targets/matrix-worker.yaml")).artifact
        .context,
      "apps/matrix-worker",
    );
    assert.deepEqual(JSON.parse(read("ci/oci-plan.json")).deploy_targets, [
      managed,
    ]);
    const workflow = (name: string) =>
      parse(readFileSync(path.join(root, ".github/workflows", name), "utf8"));
    const live = workflow("oci-acceptance.yml");
    assert.deepEqual(Object.keys(live.on), ["workflow_dispatch"]);
    const job = live.jobs["package-only-live"];
    assert.match(
      job.if,
      /github.repository == 'BootstrapLaboratory\/rush-delivery'/,
    );
    assert.ok(
      job.steps.some(
        (s: { if?: string; run?: string }) =>
          s.if?.includes("always()") &&
          s.run?.includes("package-only-registry.mjs recover"),
      ),
    );
    assert.deepEqual(job.steps.at(-1).with.path.trim().split("\n"), [
      "${{ runner.temp }}/rush-delivery-oci-acceptance-diagnostic.txt",
      "${{ runner.temp }}/rush-delivery-package-only-namespace.txt",
    ]);
    const smoke = workflow("release-smoke.yml");
    assert.deepEqual(smoke.permissions, { contents: "read" });
    const runtime = smoke.jobs["package-only-module"].steps.find(
      (s: { id?: string }) => s.id === "runtime",
    );
    assert.match(runtime.run, /RELEASE_SMOKE_EXPECTED_SHA/);
    assert.match(runtime.run, /DAGGER_LEAVE_OLD_ENGINE=true/);
    assert.deepEqual(
      smoke.jobs["package-only-module"].steps.flatMap(
        ({ run }: { run?: string }) => (run === undefined ? [] : [run]),
      ),
      [
        runtime.run,
        "bash test/scripts/ci-candidate-engine.sh",
        "bash test/scripts/run-package-only-release-smoke.sh",
        "bash test/scripts/run-rush-toolchain-engine.sh --consumer release",
      ],
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
