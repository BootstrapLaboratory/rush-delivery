import { Ajv2020 } from "ajv/dist/2020.js";
import * as assert from "node:assert/strict";
import { lstat, readdir, readFile, stat } from "node:fs/promises";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

import {
  assertManagedTargetSelection,
  formatMetadataContractValidationResult,
  validatedTargetInventory,
  type MetadataContractRepository,
  validateMetadataContractRepository,
} from "../src/metadata/metadata-contract.ts";
import { buildDeploymentPlan } from "../src/planning/build-deployment-plan.ts";
import { parseServicesMesh } from "../src/planning/parse-services-mesh.ts";
import { buildPackageActionPlan } from "../src/stages/package-stage/package-action-plan.ts";
import { parsePackageTarget } from "../src/stages/package-stage/parse-package-target.ts";
import { rushToolchainPath } from "../src/rush-toolchain/metadata-paths.ts";
import { parseRushToolchain } from "../src/rush-toolchain/parse.ts";
import {
  readOptionalRushToolchain,
  rushExecutionPolicy,
} from "../src/rush-toolchain/read.ts";

class LocalMetadataRepository implements MetadataContractRepository {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  async entries(relativePath: string): Promise<string[]> {
    return readdir(path.join(this.root, relativePath));
  }

  async exists(
    relativePath: string,
    expectedType: "directory" | "file",
  ): Promise<boolean> {
    try {
      const entry = await stat(path.join(this.root, relativePath));
      return expectedType === "file" ? entry.isFile() : entry.isDirectory();
    } catch {
      return false;
    }
  }

  async isSymlink(relativePath: string): Promise<boolean> {
    try {
      return (await lstat(path.join(this.root, relativePath))).isSymbolicLink();
    } catch {
      return false;
    }
  }

  async readTextFile(relativePath: string): Promise<string> {
    return readFile(path.join(this.root, relativePath), "utf8");
  }
}

class MemoryMetadataRepository implements MetadataContractRepository {
  private readonly files: Record<string, string>;

  constructor(files: Record<string, string>) {
    this.files = files;
  }

  async entries(relativePath: string): Promise<string[]> {
    const prefix =
      relativePath === "."
        ? ""
        : relativePath.endsWith("/")
          ? relativePath
          : `${relativePath}/`;
    const entries = new Set<string>();

    for (const filePath of Object.keys(this.files)) {
      if (!filePath.startsWith(prefix)) {
        continue;
      }

      const remainingPath = filePath.slice(prefix.length);
      if (remainingPath.length === 0) {
        continue;
      }

      entries.add(remainingPath.split("/")[0]);
    }

    return [...entries].sort();
  }

  async exists(
    relativePath: string,
    expectedType: "directory" | "file",
  ): Promise<boolean> {
    if (expectedType === "file") {
      return relativePath in this.files;
    }

    if (relativePath === ".") {
      return true;
    }

    const prefix = relativePath.endsWith("/")
      ? relativePath
      : `${relativePath}/`;
    return Object.keys(this.files).some((filePath) =>
      filePath.startsWith(prefix),
    );
  }

  async isSymlink(_relativePath: string): Promise<boolean> {
    return false;
  }

  async readTextFile(relativePath: string): Promise<string> {
    const contents = this.files[relativePath];
    if (contents === undefined) {
      throw new Error(`Missing file ${relativePath}`);
    }

    return contents;
  }
}

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDirectory, "fixtures/rush-repo");
const ociExampleRoot = path.resolve(
  testDirectory,
  "../examples/oci-application-image-rush-repo",
);

function validMetadataFiles(): Record<string, string> {
  return {
    ".dagger/deploy/services-mesh.yaml": [
      "services:",
      "  server:",
      "    deploy_after: []",
      "  webapp:",
      "    deploy_after:",
      "      - server",
      "",
    ].join("\n"),
    ".dagger/deploy/targets/server.yaml": [
      "name: server",
      "deploy_script: deploy/server.sh",
      "runtime:",
      "  image: node:24-bookworm-slim",
      "  pass_env:",
      "    - CLOUD_RUN_REGION",
      "  dry_run_defaults:",
      "    CLOUD_RUN_REGION: europe-west4",
      "",
    ].join("\n"),
    ".dagger/deploy/targets/webapp.yaml": [
      "name: webapp",
      "deploy_script: deploy/webapp.sh",
      "runtime:",
      "  image: node:24-bookworm-slim",
      "",
    ].join("\n"),
    ".dagger/package/targets/server.yaml": [
      "name: server",
      "artifact:",
      "  kind: rush_deploy_archive",
      "  project: server",
      "  scenario: server",
      "  output: common/deploy/server",
      "",
    ].join("\n"),
    ".dagger/package/targets/webapp.yaml": [
      "name: webapp",
      "build:",
      "  pass_env:",
      "    - WEBAPP_URL",
      "  map_env:",
      "    VITE_GRAPHQL_HTTP: WEBAPP_VITE_GRAPHQL_HTTP",
      "  dry_run_defaults:",
      "    WEBAPP_URL: https://webapp.example.test",
      "    WEBAPP_VITE_GRAPHQL_HTTP: https://api.example.test/graphql",
      "artifact:",
      "  kind: directory",
      "  path: apps/webapp/dist",
      "",
    ].join("\n"),
    ".dagger/validate/targets/server.yaml": [
      "name: server",
      "steps:",
      "  - name: smoke",
      "    command: npm",
      "    args: [--version]",
      "",
    ].join("\n"),
    ".dagger/release/npm.yaml": [
      "kind: npm",
      "versioning:",
      "  strategy: rush-change-files",
      "  target_branch: main",
      "auth:",
      "  kind: token",
      "  token_env: NPM_TOKEN",
      "publish:",
      "  registry: https://registry.npmjs.org/",
      "  tag: latest",
      "  access: public",
      "  provenance: true",
      "",
    ].join("\n"),
    ".dagger/rush-cache/providers.yaml": [
      "cache:",
      "  version: v1",
      "  paths:",
      "    - common/temp/node_modules",
      "    - common/temp/pnpm-store",
      "providers:",
      "  github:",
      "    kind: github_container_registry",
      "    repository_env: GITHUB_REPOSITORY",
      "    token_env: GITHUB_TOKEN",
      "    username_env: GITHUB_ACTOR",
      "",
    ].join("\n"),
    "common/config/rush/.npmrc-publish":
      "//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n",
    "common/config/rush/pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    "apps/server/package.json": "{}",
    "apps/webapp/package.json": "{}",
    "deploy/server.sh": "#!/usr/bin/env bash\n",
    "deploy/webapp.sh": "#!/usr/bin/env bash\n",
    "rush.json": JSON.stringify({
      projects: [
        { packageName: "server", projectFolder: "apps/server" },
        { packageName: "webapp", projectFolder: "apps/webapp" },
      ],
    }),
  };
}

function releaseOnlyMetadataFiles(): Record<string, string> {
  return {
    ".dagger/release/npm.yaml": [
      "kind: npm",
      "versioning:",
      "  strategy: rush-change-files",
      "  target_branch: main",
      "auth:",
      "  kind: token",
      "  token_env: NPM_TOKEN",
      "publish:",
      "  registry: https://registry.npmjs.org/",
      "  tag: latest",
      "  access: public",
      "  provenance: true",
      "",
    ].join("\n"),
    "common/config/rush/.npmrc-publish":
      "//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n",
    "packages/library/package.json": "{}",
    "rush.json": JSON.stringify({
      projects: [
        {
          packageName: "@example/library",
          projectFolder: "packages/library",
        },
      ],
    }),
  };
}

function addOciPackage(
  files: Record<string, string>,
  target: string,
  options: { packageOnly?: boolean; image?: string } = {},
): string {
  const projectFolder = `apps/${target}`;
  const rush = JSON.parse(files["rush.json"]) as {
    projects: { packageName: string; projectFolder: string }[];
  };
  if (!rush.projects.some((project) => project.packageName === target)) {
    rush.projects.push({ packageName: target, projectFolder });
    files["rush.json"] = JSON.stringify(rush);
  }
  files[`${projectFolder}/package.json`] = "{}";
  files[`${projectFolder}/Dockerfile`] = "FROM scratch\n";
  files[".dagger/application-images/grype.yaml"] = "ignore: []\n";
  const metadataPath = `.dagger/package/targets/${target}.yaml`;
  files[metadataPath] = [
    `name: ${target}`,
    ...(options.packageOnly ? ["delivery: package_only"] : []),
    "artifact:",
    "  kind: oci_image",
    `  context: ${projectFolder}`,
    `  dockerfile: ${projectFolder}/Dockerfile`,
    `  image: ${options.image ?? target}`,
    "  platform: linux/amd64",
    "  scan:",
    "    fail_on: [high, critical]",
    "    ignore_file: .dagger/application-images/grype.yaml",
    "",
  ].join("\n");
  return metadataPath;
}

function packageOnlyMetadataFiles() {
  const files = validMetadataFiles();
  const metadataPath = addOciPackage(files, "customer-image", {
    packageOnly: true,
  });
  return { files, metadataPath };
}

test("validates a marked OCI package beside legacy targets without changing public result keys", async () => {
  const { files } = packageOnlyMetadataFiles();
  for (const options of [
    {},
    { validate_application_image_provider_metadata: false },
  ]) {
    const result = await validateMetadataContractRepository(
      new MemoryMetadataRepository(files),
      options,
    );
    assert.deepEqual(
      JSON.parse(formatMetadataContractValidationResult(result)),
      {
        deploy_targets: ["server", "webapp"],
        package_targets: ["customer-image", "server", "webapp"],
        release_targets: ["npm"],
        rush_projects: ["customer-image", "server", "webapp"],
        validation_targets: ["server"],
      },
    );
    assert.deepEqual(validatedTargetInventory(result), {
      managed: new Set(["server", "webapp"]),
      packageOnly: new Set(["customer-image"]),
    });
    assert.doesNotThrow(() => assertManagedTargetSelection(result, ["server"]));
    assert.doesNotThrow(() => assertManagedTargetSelection(result, []));
    for (const targets of [
      ["customer-image"],
      ["server", "customer-image"],
      ["unknown"],
    ]) {
      assert.throws(
        () => assertManagedTargetSelection(result, targets),
        /only managed targets/,
      );
    }
  }
});

test("refuses ambiguous or unmarked Package declarations and mesh edges to package-only targets", async () => {
  const mesh = ".dagger/deploy/services-mesh.yaml";
  for (const { mutate, error } of [
    {
      mutate: (files, file) => {
        files[file] = files[file].replace("delivery: package_only\n", "");
      },
      error:
        /Package target metadata ".+customer-image.yaml" is not referenced by services mesh/,
    },
    {
      mutate: (files) => {
        files[mesh] += "  customer-image:\n    deploy_after: []\n";
      },
      error:
        /Package-only target "customer-image" must not be listed in services mesh/,
    },
    {
      mutate: (files) => {
        files[".dagger/deploy/targets/customer-image.yaml"] =
          "name: customer-image\ndeploy_script: deploy/server.sh\n";
      },
      error:
        /Package-only target "customer-image" must not have Deploy target metadata/,
    },
    {
      mutate: (files) => {
        files[mesh] = files[mesh].replace(
          "deploy_after: []",
          "deploy_after: [customer-image]",
        );
      },
      error: /Unknown dependency "customer-image" referenced by "server"/,
    },
    {
      mutate: (files, file) => {
        files[file] = "name: [malformed\n";
      },
      error: /Package target "customer-image" metadata file .+ is invalid/,
    },
  ] satisfies Array<{
    mutate: (files: Record<string, string>, file: string) => void;
    error: RegExp;
  }>) {
    const { files, metadataPath } = packageOnlyMetadataFiles();
    mutate(files, metadataPath);
    await assert.rejects(
      validateMetadataContractRepository(new MemoryMetadataRepository(files)),
      error,
    );
  }
});

test("validates an unselected package-only target's Rush membership, paths and build environment", async () => {
  const { files, metadataPath } = packageOnlyMetadataFiles();
  files["rush.json"] = validMetadataFiles()["rush.json"];
  files[metadataPath] = files[metadataPath].replace(
    "name: customer-image",
    "name: different-image",
  );
  files[metadataPath] += "build:\n  pass_env: [MISSING_DEFAULT]\n";
  delete files["apps/customer-image/Dockerfile"];
  delete files[".dagger/application-images/grype.yaml"];
  await assert.rejects(
    validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    (error: Error) => {
      for (const issue of [
        /must declare name "customer-image", got "different-image"/,
        /Package target "customer-image" must match a Rush project packageName/,
        /OCI dockerfile "apps\/customer-image\/Dockerfile" must exist/,
        /OCI scan ignore_file ".dagger\/application-images\/grype.yaml" must exist/,
        /build env "MISSING_DEFAULT" must have a dry_run_defaults value/,
      ])
        assert.match(error.message, issue);
      return true;
    },
  );
});

test("rejects shared registry image paths whenever a package-only target participates", async () => {
  const { files, metadataPath } = packageOnlyMetadataFiles();
  addOciPackage(files, "server", { image: "team/shared" });
  addOciPackage(files, "webapp", { image: "team/shared" });
  const repository = new MemoryMetadataRepository(files);
  // Two legacy managed targets are not newly rejected.
  await validateMetadataContractRepository(repository);
  const original = files[metadataPath];
  files[metadataPath] = original.replace(
    "image: customer-image",
    "image: team/shared",
  );
  await assert.rejects(
    validateMetadataContractRepository(repository, {
      validate_application_image_provider_metadata: false,
    }),
    /OCI image path "team\/shared" is shared by Package targets "customer-image", "server", "webapp"/,
  );
  files[metadataPath] = original;
  addOciPackage(files, "second-image", {
    packageOnly: true,
    image: "customer-image",
  });
  await assert.rejects(
    validateMetadataContractRepository(repository),
    /OCI image path "customer-image" is shared by Package targets "customer-image", "second-image"/,
  );
});

test("validates the fixture repository metadata contract", async () => {
  const result = await validateMetadataContractRepository(
    new LocalMetadataRepository(repoRoot),
  );

  assert.deepEqual(result.deploy_targets, ["server", "webapp"]);
  assert.deepEqual(result.package_targets, ["server", "webapp"]);
  assert.deepEqual(result.release_targets, ["npm"]);
  assert.deepEqual(result.validation_targets, ["server"]);
  assert.ok(result.rush_projects.includes("server"));
  assert.ok(result.rush_projects.includes("webapp"));
});

test("validates the canonical OCI example metadata contract", async () => {
  const result = await validateMetadataContractRepository(
    new LocalMetadataRepository(ociExampleRoot),
  );

  assert.deepEqual(result.deploy_targets, ["control-plane-api"]);
  assert.deepEqual(result.package_targets, ["control-plane-api"]);
  assert.deepEqual(result.rush_projects, ["control-plane-api"]);
});

test("accepts a complete framework metadata contract", async () => {
  const result = await validateMetadataContractRepository(
    new MemoryMetadataRepository(validMetadataFiles()),
  );

  assert.deepEqual(result.deploy_targets, ["server", "webapp"]);
  assert.deepEqual(result.package_targets, ["server", "webapp"]);
  assert.deepEqual(result.release_targets, ["npm"]);
  assert.deepEqual(result.validation_targets, ["server"]);
});

test("Rush run_as schema, loader and repository validation agree", async () => {
  const ajv = new Ajv2020();
  const schema = ajv.compile(
    JSON.parse(
      await readFile(
        path.join(testDirectory, "../schemas/rush-toolchain.schema.json"),
        "utf8",
      ),
    ),
  );
  const released = ajv.compile(
    JSON.parse(
      await readFile(
        path.join(
          testDirectory,
          "../schemas/v0.11.0/rush-toolchain.schema.json",
        ),
        "utf8",
      ),
    ),
  );
  const legacy = parseYaml(
    await readFile(
      path.join(testDirectory, "fixtures/rush-toolchain.yaml"),
      "utf8",
    ),
  );
  const download = legacy.downloads[0];
  const v2 = parseYaml(
    await readFile(
      path.join(testDirectory, "fixtures/rush-toolchain-run-as.yaml"),
      "utf8",
    ),
  );
  const repository = (config?: unknown) =>
    new MemoryMetadataRepository({
      ...validMetadataFiles(),
      ...(config === undefined
        ? {}
        : { [rushToolchainPath]: JSON.stringify(config) }),
    });

  const absent = repository();
  await validateMetadataContractRepository(absent);
  assert.equal(await readOptionalRushToolchain(absent), undefined);
  assert.deepEqual(rushExecutionPolicy(undefined), { kind: "legacy" });
  assert.equal(released(legacy), true);
  assert.equal(released(v2), false);

  for (const [label, config] of [
    ["legacy", legacy],
    ["no downloads, distinct IDs", v2],
    ["one download", { ...v2, downloads: [download] }],
    [
      "16 downloads",
      {
        ...v2,
        downloads: Array.from({ length: 16 }, (_, i) => ({
          ...download,
          destination: `/usr/local/bin/tool-${i}`,
        })),
      },
    ],
    [
      "lower and upper ID bounds",
      { ...v2, run_as: { uid: 1, gid: 2147483647 } },
    ],
    ["runtime-sized IDs", { ...v2, run_as: { uid: 65532, gid: 65532 } }],
  ] as const) {
    const repo = repository(config);
    assert.equal(schema(config), true, label);
    await validateMetadataContractRepository(repo);
    const parsed = await readOptionalRushToolchain(repo);
    assert.deepEqual(parsed, config, label);
    assert.deepEqual(
      rushExecutionPolicy(parsed),
      config.version === v2.version
        ? { kind: "non-root", identity: config.run_as }
        : { kind: "legacy" },
      label,
    );
  }

  async function reject(config: unknown, label: string, schemaValid = false) {
    const repo = repository(config);
    assert.equal(
      schema(JSON.parse(JSON.stringify(config))),
      schemaValid,
      label,
    );
    assert.throws(
      () => parseRushToolchain(JSON.stringify(config)),
      /Rush toolchain/,
      label,
    );
    await assert.rejects(
      readOptionalRushToolchain(repo),
      /Rush toolchain/,
      label,
    );
    await assert.rejects(
      validateMetadataContractRepository(repo),
      /Rush toolchain metadata file "\.dagger\/toolchains\/rush\.yaml" is invalid/,
      label,
    );
  }

  for (const [label, config] of [
    ["v1 with run_as", { ...legacy, run_as: v2.run_as }],
    ["v1 empty downloads", { ...legacy, downloads: [] }],
    ["17 downloads", { ...v2, downloads: Array(17).fill(download) }],
    ["bad checksum", { ...v2, downloads: [{ ...download, sha256: "wrong" }] }],
    ["wrong platform", { ...v2, platform: "linux/arm64" }],
    ["unpinned image", { ...v2, base_image: "node:24-bookworm-slim" }],
    ["unknown version", { ...v2, version: "rush-delivery-rush-toolchain/v3" }],
    ["unknown top-level key", { ...v2, user: "node" }],
    ["unknown identity key", { ...v2, run_as: { ...v2.run_as, groups: [] } }],
    ["non-mapping identity", { ...v2, run_as: [1001, 1002] }],
    ["missing identity", { ...v2, run_as: undefined }],
    ["missing downloads", { ...v2, downloads: undefined }],
    ["null downloads", { ...v2, downloads: null }],
    ["null identity", { ...v2, run_as: null }],
  ] as const) {
    await reject(config, label);
  }
  for (const field of ["uid", "gid"] as const) {
    for (const value of [
      undefined,
      null,
      0,
      -1,
      1.5,
      2147483648,
      true,
      "1001",
    ]) {
      await reject(
        { ...v2, run_as: { ...v2.run_as, [field]: value } },
        `${field}: ${value}`,
      );
    }
  }
  // JSON Schema checks record shape; the parser additionally checks uniqueness
  // of a particular property across different records.
  await reject(
    { ...v2, downloads: [download, { ...download, sha256: "1".repeat(64) }] },
    "duplicate destination",
    true,
  );
});

test("a toolchain metadata directory is not treated as an absent policy", async () => {
  const repo = new MemoryMetadataRepository({
    ...validMetadataFiles(),
    [`${rushToolchainPath}/unexpected`]: "",
  });
  await assert.rejects(
    readOptionalRushToolchain(repo),
    /must resolve to a regular file/,
  );
  await assert.rejects(
    validateMetadataContractRepository(repo),
    /Rush toolchain metadata file "\.dagger\/toolchains\/rush\.yaml" is invalid/,
  );
});

test("validates OCI package files and optional application image provider metadata", async () => {
  const files = validMetadataFiles();
  files[".dagger/package/targets/server.yaml"] = [
    "name: server",
    "artifact:",
    "  kind: oci_image",
    "  context: apps/server",
    "  dockerfile: apps/server/Dockerfile",
    "  image: platform/server",
    "  platform: linux/amd64",
    "  scan:",
    "    fail_on: [high, critical]",
    "    ignore_file: .dagger/application-images/grype.yaml",
    "",
  ].join("\n");
  files["apps/server/Dockerfile"] = "FROM scratch\n";
  files[".dagger/application-images/grype.yaml"] = "ignore: []\n";
  files[".dagger/application-images/providers.yaml"] = [
    "providers:",
    "  release:",
    "    kind: oci_registry",
    "    registry: registry.example",
    "    repository_prefix: example/platform",
    "    username_env: OCI_USERNAME",
    "    token_env: OCI_TOKEN",
    "    signing_key_env: OCI_SIGNING_KEY",
    "    signing_password_env: OCI_SIGNING_PASSWORD",
    "    verification_key_env: OCI_SIGNING_PUBLIC_KEY",
    "",
  ].join("\n");

  const result = await validateMetadataContractRepository(
    new MemoryMetadataRepository(files),
    { require_application_image_provider_metadata: true },
  );

  assert.ok(result.package_targets.includes("server"));
});

test("does not require application image provider metadata for existing projects", async () => {
  const result = await validateMetadataContractRepository(
    new MemoryMetadataRepository(validMetadataFiles()),
    { require_application_image_provider_metadata: false },
  );

  assert.deepEqual(result.package_targets, ["server", "webapp"]);
});

test("explicit metadata validation rejects an OCI Dockerfile outside its context", async () => {
  const files = validMetadataFiles();
  files[".dagger/package/targets/server.yaml"] = [
    "name: server",
    "artifact:",
    "  kind: oci_image",
    "  context: apps/server",
    "  dockerfile: deploy/server.Dockerfile",
    "  image: server",
    "  platform: linux/amd64",
    "  scan:",
    "    fail_on: [critical]",
    "",
  ].join("\n");
  files["deploy/server.Dockerfile"] = "FROM scratch\n";

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files), {
        require_application_image_provider_metadata: false,
      }),
    /OCI image dockerfile must be inside its context/,
  );
});

test("full validation refuses invalid unused test metadata without leaking its contents", async () => {
  const files = validMetadataFiles();
  files[".dagger/test-services/rush.yaml"] = "private-sentinel: [";
  await assert.rejects(
    validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    { message: ".dagger/test-services/rush.yaml: invalid-yaml" },
  );
});

test("accepts release-only metadata without deploy or cache metadata when scoped for package release", async () => {
  const result = await validateMetadataContractRepository(
    new MemoryMetadataRepository({
      ...releaseOnlyMetadataFiles(),
      ".dagger/test-services/rush.yaml": "private-sentinel: [",
    }),
    {
      require_deploy_metadata: false,
      require_rush_cache_metadata: false,
    },
  );

  assert.deepEqual(result.deploy_targets, []);
  assert.deepEqual(result.package_targets, []);
  assert.deepEqual(result.release_targets, ["npm"]);
  assert.deepEqual(result.rush_projects, ["@example/library"]);
  assert.deepEqual(result.validation_targets, []);
});

test("still validates optional Rush cache metadata when present", async () => {
  const files = validMetadataFiles();

  files[".dagger/rush-cache/providers.yaml"] += "unexpected: true\n";

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files), {
        require_rush_cache_metadata: false,
      }),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(
        error.message,
        /Rush cache provider metadata file ".+providers\.yaml" is invalid: Rush cache providers file has unsupported field: unexpected\./,
      );
      return true;
    },
  );
});

test("requires Rush cache metadata only when requested", async () => {
  const files = validMetadataFiles();

  delete files[".dagger/rush-cache/providers.yaml"];

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(
        error.message,
        /Rush cache provider metadata file ".+providers\.yaml" must exist\./,
      );
      return true;
    },
  );

  const result = await validateMetadataContractRepository(
    new MemoryMetadataRepository(files),
    {
      require_rush_cache_metadata: false,
    },
  );

  assert.deepEqual(result.deploy_targets, ["server", "webapp"]);
  assert.deepEqual(result.release_targets, ["npm"]);
});

test("accepts adding a deploy target through metadata only", async () => {
  const files = validMetadataFiles();

  files["rush.json"] = JSON.stringify({
    projects: [
      { packageName: "server", projectFolder: "apps/server" },
      { packageName: "webapp", projectFolder: "apps/webapp" },
      { packageName: "worker", projectFolder: "apps/worker" },
    ],
  });
  files[".dagger/deploy/services-mesh.yaml"] = [
    "services:",
    "  server:",
    "    deploy_after: []",
    "  webapp:",
    "    deploy_after:",
    "      - server",
    "  worker:",
    "    deploy_after:",
    "      - server",
    "",
  ].join("\n");
  files[".dagger/deploy/targets/worker.yaml"] = [
    "name: worker",
    "deploy_script: deploy/worker.sh",
    "runtime:",
    "  image: node:24-bookworm-slim",
    "  pass_env:",
    "    - WORKER_REGION",
    "  dry_run_defaults:",
    "    WORKER_REGION: local",
    "",
  ].join("\n");
  files[".dagger/package/targets/worker.yaml"] = [
    "name: worker",
    "artifact:",
    "  kind: directory",
    "  path: apps/worker/dist",
    "",
  ].join("\n");
  files[".dagger/validate/targets/worker.yaml"] = [
    "name: worker",
    "steps:",
    "  - name: smoke",
    "    command: npm",
    "    args: [--prefix, apps/worker, run, ci:smoke]",
    "",
  ].join("\n");
  files["apps/worker/package.json"] = "{}";
  files["deploy/worker.sh"] = "#!/usr/bin/env bash\n";

  const result = await validateMetadataContractRepository(
    new MemoryMetadataRepository(files),
  );
  assert.deepEqual(result.deploy_targets, ["server", "webapp", "worker"]);
  assert.deepEqual(result.package_targets, ["server", "webapp", "worker"]);
  assert.deepEqual(result.release_targets, ["npm"]);
  assert.deepEqual(result.validation_targets, ["server", "worker"]);
  assert.deepEqual(result.rush_projects, ["server", "webapp", "worker"]);

  assert.deepEqual(
    buildDeploymentPlan(
      parseServicesMesh(files[".dagger/deploy/services-mesh.yaml"]),
      result.deploy_targets,
    ),
    {
      selectedTargets: ["server", "webapp", "worker"],
      waves: [
        [{ target: "server" }],
        [{ target: "webapp" }, { target: "worker" }],
      ],
    },
  );
  assert.deepEqual(
    buildPackageActionPlan(
      "worker",
      parsePackageTarget(files[".dagger/package/targets/worker.yaml"]),
      "deploy-target",
    ),
    {
      artifact: {
        deploy_path: "apps/worker/dist",
        kind: "directory",
        path: "apps/worker/dist",
      },
      commands: [],
      validations: [{ kind: "directory", path: "apps/worker/dist" }],
    },
  );
});

test("reports cross-file metadata contract issues together", async () => {
  const files = validMetadataFiles();

  delete files[".dagger/package/targets/webapp.yaml"];
  files[".dagger/deploy/targets/orphan.yaml"] =
    files[".dagger/deploy/targets/webapp.yaml"];
  files[".dagger/validate/targets/ghost.yaml"] = "name: ghost\nsteps: []\n";
  files[".dagger/deploy/targets/server.yaml"] += "unexpected: true\n";
  files[".dagger/rush-cache/providers.yaml"] += "unexpected: true\n";

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(
        error.message,
        /Deploy target "server" metadata file ".+server\.yaml" is invalid: Deploy target file has unsupported field: unexpected\./,
      );
      assert.match(
        error.message,
        /Package target "webapp" metadata file ".+webapp\.yaml" must exist\./,
      );
      assert.match(
        error.message,
        /Deploy target metadata ".+orphan\.yaml" is not referenced by services mesh\./,
      );
      assert.match(
        error.message,
        /Validation target "ghost" must match a Rush project packageName\./,
      );
      assert.match(
        error.message,
        /Rush cache provider metadata file ".+providers\.yaml" is invalid: Rush cache providers file has unsupported field: unexpected\./,
      );
      return true;
    },
  );
});

test("reports invalid NPM release metadata", async () => {
  const files = validMetadataFiles();

  files[".dagger/release/npm.yaml"] += "unexpected: true\n";
  delete files["common/config/rush/.npmrc-publish"];

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(
        error.message,
        /NPM release metadata file ".+npm\.yaml" is invalid: NPM release file has unsupported field: unexpected\./,
      );
      return true;
    },
  );
});

test("requires .npmrc-publish for NPM token release metadata", async () => {
  const files = validMetadataFiles();

  delete files["common/config/rush/.npmrc-publish"];

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(
        error.message,
        /NPM release token auth \.npmrc-publish file "common\/config\/rush\/\.npmrc-publish" must exist\./,
      );
      return true;
    },
  );
});

test("reports unsafe deploy runtime workspace paths", async () => {
  const files = validMetadataFiles();

  files[".dagger/deploy/targets/server.yaml"] = [
    "name: server",
    "deploy_script: deploy/server.sh",
    "runtime:",
    "  image: node:24-bookworm-slim",
    "  workspace:",
    "    dirs:",
    "      - ../server-artifact",
    "",
  ].join("\n");

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(
        error.message,
        /Deploy target "server" metadata file ".+server\.yaml" is invalid: Deploy target runtime workspace dirs entry must stay inside the repository\./,
      );
      return true;
    },
  );
});

test("execution-scoped validation can skip an invalid unused application provider file", async () => {
  const files = validMetadataFiles();
  files[".dagger/application-images/providers.yaml"] = "not: valid\n";

  const result = await validateMetadataContractRepository(
    new MemoryMetadataRepository(files),
    { validate_application_image_provider_metadata: false },
  );

  assert.deepEqual(result.package_targets, ["server", "webapp"]);

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    /Application image provider metadata file.+is invalid/,
  );
});

test("repository-wide validation reports provider credential projections across metadata files", async () => {
  const { files, metadataPath } = packageOnlyMetadataFiles();
  files[".dagger/application-images/providers.yaml"] = [
    "providers:",
    "  release:",
    "    kind: oci_registry",
    "    registry: registry.example",
    "    repository_prefix: example/release",
    "    username_env: RELEASE_USERNAME",
    "    token_env: RELEASE_TOKEN",
    "    signing_key_env: RELEASE_SIGNING_KEY",
    "    signing_password_env: RELEASE_SIGNING_PASSWORD",
    "    verification_key_env: RELEASE_VERIFICATION_KEY",
    "",
  ].join("\n");
  files[metadataPath] += [
    "build:",
    "  pass_env: [RELEASE_TOKEN]",
    "  dry_run_defaults:",
    "    RELEASE_TOKEN: protected-build-default-sentinel",
    "",
  ].join("\n");
  await validateMetadataContractRepository(
    new MemoryMetadataRepository(files),
    {
      validate_application_image_provider_metadata: false,
    },
  );
  files[".dagger/package/targets/webapp.yaml"] = [
    "name: webapp",
    "build:",
    "  pass_env: [RELEASE_USERNAME]",
    "  map_env:",
    "    APP_TOKEN: RELEASE_TOKEN",
    "  dry_run_defaults:",
    "    RELEASE_USERNAME: dry-user",
    "    RELEASE_TOKEN: dry-token",
    "artifact:",
    "  kind: directory",
    "  path: apps/webapp/dist",
    "",
  ].join("\n");
  files[".dagger/deploy/targets/server.yaml"] = [
    "name: server",
    "deploy_script: deploy/server.sh",
    "runtime:",
    "  image: node:24-bookworm-slim",
    "  required_host_env: [RELEASE_SIGNING_KEY]",
    "  file_mounts:",
    "    - source_var: RELEASE_SIGNING_KEY",
    "      target: /run/signing-key",
    "",
  ].join("\n");
  files[".dagger/release/npm.yaml"] = files[".dagger/release/npm.yaml"].replace(
    "token_env: NPM_TOKEN",
    "token_env: RELEASE_VERIFICATION_KEY",
  );

  await assert.rejects(
    () =>
      validateMetadataContractRepository(new MemoryMetadataRepository(files)),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(
        error.message,
        /provider "release" credential field "token_env" protects environment variable "RELEASE_TOKEN".+package target "customer-image".+build.pass_env/,
      );
      assert.doesNotMatch(error.message, /protected-build-default-sentinel/);
      assert.match(
        error.message,
        /provider "release" credential field "username_env" protects environment variable "RELEASE_USERNAME".+package target "webapp".+build.pass_env/,
      );
      assert.match(
        error.message,
        /provider "release" credential field "token_env" protects environment variable "RELEASE_TOKEN".+package target "webapp".+build.map_env source/,
      );
      assert.match(
        error.message,
        /provider "release" credential field "signing_key_env" protects environment variable "RELEASE_SIGNING_KEY".+deploy target "server".+required_host_env/,
      );
      assert.match(
        error.message,
        /provider "release" credential field "verification_key_env" protects environment variable "RELEASE_VERIFICATION_KEY".+npm release "npm".+auth.token_env/,
      );
      return true;
    },
  );
});

test("repository-wide validation rejects coordinate aliases from composed provider metadata", async () => {
  for (const [coordinateName, extraFiles] of [
    ["NPM_TOKEN", {}],
    ["GITHUB_TOKEN", {}],
    [
      "TOOLCHAIN_TOKEN",
      {
        ".dagger/toolchain-images/providers.yaml": [
          "providers:",
          "  github:",
          "    kind: github_container_registry",
          "    repository_env: TOOLCHAIN_REPOSITORY",
          "    token_env: TOOLCHAIN_TOKEN",
          "    username_env: TOOLCHAIN_USERNAME",
          "",
        ].join("\n"),
      },
    ],
  ] as const) {
    const files: Record<string, string> = {
      ...validMetadataFiles(),
      ...extraFiles,
    };
    files[".dagger/application-images/providers.yaml"] = [
      "providers:",
      "  release:",
      "    kind: oci_registry",
      `    registry_env: ${coordinateName}`,
      "    repository_prefix: example/release",
      "    username_env: RELEASE_USERNAME",
      "    token_env: RELEASE_TOKEN",
      "    signing_key_env: RELEASE_SIGNING_KEY",
      "    signing_password_env: RELEASE_SIGNING_PASSWORD",
      "    verification_key_env: RELEASE_VERIFICATION_KEY",
      "",
    ].join("\n");

    await assert.rejects(
      () =>
        validateMetadataContractRepository(new MemoryMetadataRepository(files)),
      new RegExp(`protected environment name "${coordinateName}"`),
    );
  }
});
