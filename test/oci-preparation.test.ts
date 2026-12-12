import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const library = path.join(root, "test/scripts/lib/oci-acceptance.sh");
const script = "test/scripts/run-oci-preparation.sh";
const template = "test/fixtures/oci-preparation/index.ts.template";
const marker = "rush-delivery OCI preparation passed";

test("safe preparation diagnostics decode only known stages, not raw log data", async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), "rd-prep-codes-"));
  const log = path.join(tmp, "capture");
  const heading = "OCI application image preparation failed:";
  const line = (stage: string) =>
    '7 : stderr | OCI package target "fixture-private" failed during ' +
    stage +
    ".";
  const cases: [string, string, number?][] = [
    [line("Docker image build"), "unknown"],
    [heading, "unknown"],
    [heading + "\n" + line("Docker image build"), "image-build"],
    [
      heading +
        "\n" +
        line("Docker image build") +
        " [traceparent:0123456789abcdef0123456789abcdef-0123456789abcdef]\r",
      "image-build",
    ],
    [
      heading + "\n" + line("Docker image build") + " untrusted suffix",
      "unknown",
    ],
    [
      heading + "\n" + line("Syft SBOM generation and Grype scan execution"),
      "syft-execution,grype-execution",
    ],
    [
      heading +
        "\n" +
        line("SPDX SBOM validation and Grype vulnerability policy"),
      "spdx-validation,grype-policy",
    ],
    [
      heading +
        "\n" +
        line(
          "Grype scanner severity threshold and Grype scanner output validation",
        ),
      "grype-threshold,grype-report",
    ],
    [
      heading +
        "\n" +
        line("Grype assessment helper execution") +
        "\n" +
        line("evidence preparation"),
      "grype-assessment,evidence-preparation",
    ],
    [
      heading +
        "\n" +
        line("private-credential") +
        "\n" +
        line("Grype scan execution") +
        "\n" +
        line("Grype scan execution"),
      "unknown,grype-execution",
    ],
    ["engine is shutting down", "engine-interrupted", 137],
    ["no stage", "interrupted", 137],
    ["no stage", "timeout", 124],
  ];
  try {
    for (const [capture, expected, status = 1] of cases) {
      await writeFile(log, capture + "\n");
      const result = spawnSync(
        "bash",
        [
          "-c",
          'source "$1"; oci_acceptance_preparation_detail "$2" "$3"',
          "test",
          library,
          log,
          String(status),
        ],
        { encoding: "utf8" },
      );
      assert.equal(result.status, 0);
      assert.equal(result.stderr, "");
      assert.equal(result.stdout.trim(), expected);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test("local maintainer gate checks its marker, propagates failure, and never invokes finalization", async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), "rd-prep-command-"));
  const example = "examples/oci-application-image-rush-repo";
  try {
    for (const name of [
      script,
      "test/scripts/lib/oci-acceptance.sh",
      "test/scripts/lib/oci-local-source.sh",
      "test/scripts/lib/candidate-engine.sh",
      "test/scripts/regenerate-module.sh",
      "dagger-module.toml",
      "dagger.toml",
      "dagger.lock",
      "__dagger.dispatch.ts",
      "clients/loader.gen.ts",
      "entrypoint/main.dang",
      "tsconfig.json",
      "package.json",
      "yarn.lock",
      template,
      ".devcontainer/Dockerfile",
      "src/index.ts",
    ]) {
      await mkdir(path.dirname(path.join(tmp, name)), { recursive: true });
      await copyFile(path.join(root, name), path.join(tmp, name));
    }
    // This synthetic checkout tracks just two source inputs.
    await writeFile(
      path.join(tmp, "dagger-module.toml"),
      (await readFile(path.join(tmp, "dagger-module.toml"), "utf8"))
        .split("\n")
        .filter(
          (line) =>
            !/^  "(clients|src)\//.test(line) ||
            ['  "clients/loader.gen.ts",', '  "src/index.ts",'].includes(line),
        )
        .join("\n"),
    );
    await mkdir(path.join(tmp, example), { recursive: true });
    await writeFile(path.join(tmp, example, "public"), "fixture");
    // Independent adapter test: stand in for the overlay writer.
    await writeFile(
      path.join(tmp, "test/scripts/build-oci-v081-matrix-fixture.mjs"),
      'if (process.argv[2] !== "mixed-package-only-opt-in") process.exit(1);',
    );
    await mkdir(path.join(tmp, "src/stages/package-stage"), {
      recursive: true,
    });
    for (const args of [
      ["init", "-q"],
      ["add", "."],
    ])
      assert.equal(spawnSync("git", args, { cwd: tmp }).status, 0);
    await writeFile(path.join(tmp, example, "ignored-private"), "private");
    await writeFile(
      path.join(tmp, "src/stages/package-stage/package-only-selection.ts"),
      "explicit local source",
    );
    const adapter = await readFile(path.join(tmp, template), "utf8");
    assert.match(adapter, /cache: "never"/);
    for (const fn of [
      "buildSelectedTargets",
      "assertPackageOnlySelection",
      "preparePackageTargets",
      "prepareApplicationImage",
    ])
      assert.match(adapter, new RegExp(fn + "\\("));
    assert.doesNotMatch(
      adapter,
      /finalizeApplicationImage|executeOciPackageBatch|\.publish\(|scanEvidenceSocket|fixture-grype/,
    );
    const version = (
      await readFile(path.join(tmp, ".devcontainer/Dockerfile"), "utf8")
    ).match(/^ARG DAGGER_VERSION=(\S+)$/mu);
    assert.ok(version);
    const pin = "v" + version[1];
    await writeFile(
      path.join(tmp, "dagger"),
      [
        "#!/usr/bin/env bash",
        "set -eu",
        'if [[ $1 == version ]]; then echo "version: ${TEST_PIN}"; exit 0; fi',
        'if [[ "$*" == "--silent generate --require-load --auto-apply" ]]; then sed -i "/^include = /,/^]/d" dagger-module.toml; exit 0; fi',
        "[[ $1 == --progress=logs && $2 == -m && $4 == call && $5 == check-preparation && $6 == --repo=* ]]",
        "[[ $# == 7 && $7 == '--targets-json=[\"matrix-worker\"]' ]]",
        'repo="${6#--repo=}"; [[ -f ${repo}/public && ! -e ${repo}/ignored-private ]]',
        'cmp "$3/src/index.ts" "$TEST_TEMPLATE"',
        "[[ ! -e $3/src/stages/package-stage/package-only-selection.ts ]]",
        "echo do-not-disclose >&2",
        'case "$TEST_MODE" in',
        'success) echo "' +
          marker +
          '; engine=${TEST_PIN}+1a5c6d85; targets=control-plane-api,matrix-worker";;',
        'wrong-engine) echo "' + marker + '; engine=v0.0.0";;',
        "wrong) echo do-not-disclose;;",
        'fail) echo "engine is shutting down" >&2; exit 19;;',
        "esac",
      ].join("\n"),
    );
    await chmod(path.join(tmp, "dagger"), 0o700);
    for (const [mode, status, message] of [
      ["success", 0, "Nothing published"],
      ["wrong", 1, "no verified success marker"],
      ["wrong-engine", 1, "no verified success marker"],
      ["fail", 19, "engine-interrupted"],
      ["wrong-pin", 1, "requires the project Dagger CLI"],
    ] as const) {
      const r = spawnSync("bash", [path.join(tmp, script)], {
        cwd: tmpdir(),
        encoding: "utf8",
        env: {
          PATH: tmp + ":" + process.env.PATH,
          DAGGER_ENGINE: "container+docker://rd-beta32-fixture",
          DAGGER_LEAVE_OLD_ENGINE: "true",
          TEST_MODE: mode,
          TEST_TEMPLATE: path.join(tmp, template),
          TEST_PIN: mode === "wrong-pin" ? "v0.0.0" : pin,
        },
      });
      assert.equal(r.status, status, r.stderr);
      assert.ok((r.stdout + r.stderr).includes(message));
      assert.doesNotMatch(r.stdout + r.stderr, /do-not-disclose/);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
