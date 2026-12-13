// Same consumer and Rush lifecycle, acquired via real Git at an exact commit.
// The disposable server accepts only reads, inside the engine's network.
import assert from "node:assert/strict";
import path from "node:path";
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { registerHooks } from "node:module";
import { connection, dag } from "../../../clients/dagger/core.js";
import {
  prepareConsumer,
  fingerprint,
  stages,
} from "./rush-consumer-fixture.mjs";
import { root } from "./rush-entrypoint-fixture.mjs";

registerHooks({
  resolve(specifier, context, next) {
    return specifier === "@dagger.io/dagger"
      ? {
          url: new URL("../../../clients/dagger/core.js", import.meta.url).href,
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});
const { validate } = await import("../../../src/stages/validate/validate.ts");
const { parseRushToolchain } =
  await import("../../../src/rush-toolchain/parse.ts");
const fixture = prepareConsumer("fresh");
const before = fingerprint(fixture.repo);
const token = randomBytes(24).toString("hex");
try {
  await connection(async () => {
    const repo = dag.host().directory(fixture.repo);
    const base = parseRushToolchain(
      await repo.file(".dagger/toolchains/rush.yaml").contents(),
    ).base_image;
    const service = await dag
      .container()
      .from(base)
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
        dag.setSecret("rush-consumer-test-git", token),
      )
      .withExposedPort(8080)
      .asService({ args: ["node", "/git-server.cjs"] })
      .start();
    try {
      const sourceRepositoryUrl =
        (await service.endpoint({ scheme: "http", port: 8080 })) + "/repo.git";
      writeFileSync(
        path.join(fixture.scratch, "git.env"),
        "FIXTURE_TOKEN=" + token + "\n",
        { mode: 0o600 },
      );
      const result = JSON.parse(
        await validate({
          sourceMode: "git",
          sourceAuthTokenEnv: "FIXTURE_TOKEN",
          sourceAuthUsername: "fixture-user",
          deployEnvFile: dag.host().file(path.join(fixture.scratch, "git.env")),
          sourceRepositoryUrl,
          gitSha: fixture.sha,
          eventName: "push",
          validateTargetsJson: '["matrix-worker"]',
          rushCacheProvider: "off",
          toolchainImageProvider: "off",
        }),
      );
      assert.equal(result.status, "passed");
      assert.deepEqual(result.rush_commands, stages);
      assert.deepEqual(result.validate_targets, ["matrix-worker"]);
      console.log("Rush Git-source consumer validation passed:", fixture.sha);
    } finally {
      await service.stop();
    }
  });
} finally {
  try {
    assert.equal(fingerprint(fixture.repo), before);
  } finally {
    fixture.cleanup();
  }
}
