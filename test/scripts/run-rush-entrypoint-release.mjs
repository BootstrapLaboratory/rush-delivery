// Run with: dagger run node test/scripts/run-rush-entrypoint-release.mjs
// Invoke production stage functions against a private engine service. No ports
// on the host, registry operations, live tags or production credentials.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { registerHooks } from "node:module";
import { connection, dag } from "../../clients/dagger/core.js";
import { fixture, root } from "./lib/rush-entrypoint-fixture.mjs";

// Host execution uses the bundled SDK instead of the module runtime's alias.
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
const { releasePackages } =
  await import("../../src/stages/release/release-packages.ts");
const { workflow } = await import("../../src/workflow/workflow.ts");
const f = fixture();
try {
  for (const name of ["deploy", "package"])
    fs.rmSync(path.join(f.repo, ".dagger", name), { recursive: true });
  f.write(
    "common/scripts/install-run-rush.js",
    fs.readFileSync(
      path.join(root, "test/fixtures/rush-entrypoint-wrapper.cjs"),
    ),
  );
  f.write("probe.json", JSON.stringify({ release: "live" }));
  f.npmRelease();
  const gitSha = f.commit();
  const tokens = [
    randomBytes(24).toString("hex"),
    randomBytes(24).toString("hex"),
  ];
  await connection(async () => {
    const repo = dag.host().directory(f.repo);
    const image = fs
      .readFileSync(path.join(f.repo, ".dagger/toolchains/rush.yaml"), "utf8")
      .match(/^base_image: (.+)$/m)[1];
    const service = await dag
      .container()
      .from(image)
      .withExec([
        "sh",
        "-ec",
        "apt-get update && apt-get install -y --no-install-recommends git",
      ])
      .withDirectory("/input", repo)
      .withExec([
        "git",
        "clone",
        "--bare",
        "--no-local",
        "/input",
        "/srv/repo.git",
      ])
      .withFile(
        "/git-server.cjs",
        dag
          .host()
          .file(path.join(root, "test/fixtures/rush-release-git-server.cjs")),
      )
      .withSecretVariable(
        "FIXTURE_TOKEN",
        dag.setSecret("fixture-git", tokens[0]),
      )
      .withExposedPort(8080)
      .asService({ args: ["node", "/git-server.cjs"] })
      .start();
    try {
      const envPath = path.join(f.scratch, "release.env");
      fs.writeFileSync(
        envPath,
        "FIXTURE_TOKEN=" + tokens[0] + "\nNPM_TOKEN=" + tokens[1] + "\n",
        { mode: 0o600 },
      );
      const releaseEnvFile = dag.host().file(envPath);
      const options = {
        gitSha,
        sourceMode: "git",
        sourceAuthUsername: "fixture-user",
        sourceAuthTokenEnv: "FIXTURE_TOKEN",
        sourceRepositoryUrl:
          (await service.endpoint({ scheme: "http", port: 8080 })) +
          "/repo.git",
        releaseEnvFile,
        dryRun: false,
      };
      const log = console.log;
      const lines = [];
      console.log = (...values) => lines.push(values.join(" "));
      let standalone, composed;
      try {
        standalone = await releasePackages(options);
        composed = await workflow({
          ...options,
          releaseTargetsJson: '["npm"]',
        });
      } finally {
        console.log = log;
      }
      assert.equal(JSON.parse(standalone).dry_run, false);
      assert.equal(JSON.parse(composed).release_packages.dry_run, false);
      assert.equal(JSON.parse(composed).deploy.skipped, true);
      for (const token of tokens)
        assert.ok(
          !(standalone + composed + lines.join("\n")).includes(token),
          "credential appeared in release diagnostics",
        );
    } finally {
      await service.stop();
    }
  });
  console.log("Standalone and composed npm live-path controls passed.");
} finally {
  f.cleanup();
}
