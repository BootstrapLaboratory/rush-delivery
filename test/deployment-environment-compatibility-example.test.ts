import { Ajv2020, type AnySchema } from "ajv/dist/2020.js";
import * as assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

import { resolveApplicationImageCoordinates } from "../src/application-images/coordinates.ts";
import { parseApplicationImageProviders } from "../src/application-images/parse-providers.ts";
import { parseEnvFileContents } from "../src/env/env-file.ts";
import { parseRushToolchain } from "../src/rush-toolchain/parse.ts";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDirectory, "..");
const exampleRoot = path.join(
  repoRoot,
  "examples/deployment-environment-compatibility",
);

async function readJson(relativePath: string): Promise<unknown> {
  return JSON.parse(await readFile(path.join(repoRoot, relativePath), "utf8"));
}

test("compatibility fragments satisfy root and versioned provider schemas", async () => {
  const ajv = new Ajv2020({ allErrors: true });
  for (const [exampleName, schemaName] of [
    [
      "application-image-providers.yaml",
      "application-image-providers.schema.json",
    ],
    ["rush-toolchain.yaml", "rush-toolchain.schema.json"],
  ] as const) {
    const value = parseYaml(
      await readFile(path.join(exampleRoot, exampleName), "utf8"),
    );
    for (const schemaPath of [
      `schemas/${schemaName}`,
      `schemas/v0.10.1/${schemaName}`,
      `schemas/v0.10.2/${schemaName}`,
      `schemas/v0.11.0/${schemaName}`,
    ]) {
      const validate = ajv.compile((await readJson(schemaPath)) as AnySchema);
      assert.equal(
        validate(value),
        true,
        `${exampleName} failed ${schemaPath}: ${JSON.stringify(validate.errors)}`,
      );
    }
  }
});

test("one provider resolves two coordinate-only deployment profiles", async () => {
  const providers = parseApplicationImageProviders(
    await readFile(
      path.join(exampleRoot, "application-image-providers.yaml"),
      "utf8",
    ),
  );
  const provider = providers.providers.release;
  const stagingEnv = parseEnvFileContents(
    await readFile(path.join(exampleRoot, "staging.plan.env"), "utf8"),
    "staging plan env",
  );
  const productionEnv = parseEnvFileContents(
    await readFile(path.join(exampleRoot, "production.plan.env"), "utf8"),
    "production plan env",
  );

  assert.deepEqual(
    resolveApplicationImageCoordinates("release", provider, stagingEnv),
    { registry: "ghcr.io", repositoryPrefix: "example-inc/staging" },
  );
  assert.deepEqual(
    resolveApplicationImageCoordinates("release", provider, productionEnv),
    { registry: "ghcr.io", repositoryPrefix: "example-inc/production" },
  );
  for (const credentialName of [
    provider.username_env,
    provider.token_env,
    provider.signing_key_env,
    provider.signing_password_env,
    provider.verification_key_env,
  ]) {
    assert.equal(credentialName in stagingEnv, false);
    assert.equal(credentialName in productionEnv, false);
  }
});

test("mixed-language example parses to the documented pinned toolchain", async () => {
  const definition = parseRushToolchain(
    await readFile(path.join(exampleRoot, "rush-toolchain.yaml"), "utf8"),
  );

  assert.equal(definition.platform, "linux/amd64");
  assert.match(definition.base_image, /@sha256:[a-f0-9]{64}$/u);
  assert.deepEqual(
    definition.downloads.map(({ destination, format, mode }) => ({
      destination,
      format,
      mode,
    })),
    [{ destination: "/usr/local/bin/uv", format: "tar_gz", mode: "0755" }],
  );
});

test("bundled launcher bytes match the source checkout's declared SHA-256", async () => {
  const launcher = await readFile(
    path.join(repoRoot, "github-action/rush-delivery-local"),
  );
  const { bundled, sha256 } = await launcherChecksums();
  assert.match(bundled, /^(?:unreleased|v\d+\.\d+\.\d+)$/u);
  assert.equal(
    createHash("sha256").update(launcher).digest("hex"),
    sha256[bundled],
    `Bundled ${bundled} launcher drifted; see github-action/README.md`,
  );
});

async function launcherChecksums() {
  return (await readJson("github-action/launcher-checksums.json")) as {
    bundled: string;
    sha256: Record<string, string>;
  };
}

test("install examples verify the checksum of the precise release they download", async () => {
  const { bundled, sha256 } = await launcherChecksums();
  assert.equal(
    sha256["v0.10.2"],
    "778732b8ba411b560d1116782a71cc089e39b67fdec27e13cd87a3bdcfed70e0",
  );
  assert.equal(
    sha256["v0.10.1"],
    "4606a361d2d9271d5298a92ee8101bc2cda939295483db37fc7376c47a4767f0",
  );
  const releases = new Set<string>();
  for (const guide of [
    "docs/local-copy-source-imports.md",
    "docs/tutorial/oci-application-images/README.md",
  ]) {
    const source = await readFile(path.join(repoRoot, guide), "utf8");
    const snippets = [...source.matchAll(/^```(?:bash|sh)\n([\s\S]*?)^```/gmu)]
      .map(([, body]) => body)
      .filter((body) => body.includes("/releases/download/"));
    assert.equal(snippets.length, 1, `Expected a pinned install in ${guide}`);
    const [install] = snippets;
    const download = install.match(
      /https:\/\/github\.com\/BootstrapLaboratory\/rush-delivery\/releases\/download\/(v\d+\.\d+\.\d+)\/rush-delivery-local$/mu,
    );
    const checksum = install.match(/'([a-f0-9]{64})'/u);
    assert.ok(
      download && checksum,
      `Missing release pin or SHA-256 in ${guide}`,
    );
    assert.match(install, /\| sha256sum --check --strict/u);
    const release = download[1];
    assert.equal(checksum[1], sha256[release], `Checksum mismatch in ${guide}`);
    releases.add(release);
  }
  assert.equal(releases.size, 1, "Install guides must pin the same release");
  if (bundled !== "unreleased") {
    assert.ok(releases.has(bundled), "Release docs must match bundled bytes");
  }
});
