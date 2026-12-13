import { Ajv2020, type AnySchema, type ErrorObject } from "ajv/dist/2020.js";
import * as assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { parsePackageTarget } from "../src/stages/package-stage/parse-package-target.ts";

type SchemaCase = {
  metadataPaths: string[];
  schemaPath: string;
};

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDirectory, "..");
const fixtureRoot = path.resolve(testDirectory, "fixtures/rush-repo");
const ociFixtureRoot = path.resolve(testDirectory, "fixtures/oci-contract");

async function readJson(relativePath: string): Promise<unknown> {
  return JSON.parse(await readFile(path.join(repoRoot, relativePath), "utf8"));
}

async function readYaml(relativePath: string): Promise<unknown> {
  return parseYaml(
    await readFile(path.join(fixtureRoot, relativePath), "utf8"),
  );
}

async function listYamlFiles(relativeDirectory: string): Promise<string[]> {
  const entries = await readdir(path.join(fixtureRoot, relativeDirectory));

  return entries
    .filter((entry) => entry.endsWith(".yaml"))
    .sort()
    .map((entry) => `${relativeDirectory}/${entry}`);
}

function formatSchemaErrors(errors: ErrorObject[] | null | undefined) {
  return (errors ?? [])
    .map((error) => {
      const pathPrefix = error.instancePath ? `${error.instancePath} ` : "";
      return `${pathPrefix}${error.message ?? "failed schema validation"}`;
    })
    .join("\n");
}

test("fixture Dagger metadata files satisfy their JSON schemas", async () => {
  const schemaCases: SchemaCase[] = [
    {
      metadataPaths: [".dagger/deploy/services-mesh.yaml"],
      schemaPath: "schemas/deploy-services-mesh.schema.json",
    },
    {
      metadataPaths: await listYamlFiles(".dagger/deploy/targets"),
      schemaPath: "schemas/deploy-target.schema.json",
    },
    {
      metadataPaths: await listYamlFiles(".dagger/package/targets"),
      schemaPath: "schemas/package-target.schema.json",
    },
    {
      metadataPaths: [".dagger/toolchain-images/providers.yaml"],
      schemaPath: "schemas/toolchain-image-providers.schema.json",
    },
    {
      metadataPaths: [".dagger/rush-cache/providers.yaml"],
      schemaPath: "schemas/rush-cache-providers.schema.json",
    },
    {
      metadataPaths: [".dagger/release/npm.yaml"],
      schemaPath: "schemas/npm-release.schema.json",
    },
    {
      metadataPaths: await listYamlFiles(".dagger/validate/targets"),
      schemaPath: "schemas/validation-target.schema.json",
    },
  ];

  for (const schemaCase of schemaCases) {
    const ajv = new Ajv2020({ allErrors: true });
    const validate = ajv.compile(
      (await readJson(schemaCase.schemaPath)) as AnySchema,
    );

    for (const metadataPath of schemaCase.metadataPaths) {
      const valid = validate(await readYaml(metadataPath));

      assert.ok(
        valid,
        `${metadataPath} must satisfy ${schemaCase.schemaPath}\n${formatSchemaErrors(validate.errors)}`,
      );
    }
  }
});

test("OCI metadata and manifest fixtures satisfy their JSON schemas", async () => {
  const schemaCases = [
    {
      fixturePath: "package-target.yaml",
      schemaPath: "schemas/package-target.schema.json",
      yaml: true,
    },
    {
      fixturePath: "application-image-providers.yaml",
      schemaPath: "schemas/application-image-providers.schema.json",
      yaml: true,
    },
    {
      fixturePath: "package-manifest.json",
      schemaPath: "schemas/package-manifest.schema.json",
      yaml: false,
    },
  ];

  for (const schemaCase of schemaCases) {
    const ajv = new Ajv2020({ allErrors: true });
    const validate = ajv.compile(
      (await readJson(schemaCase.schemaPath)) as AnySchema,
    );
    const source = await readFile(
      path.join(ociFixtureRoot, schemaCase.fixturePath),
      "utf8",
    );
    const value = schemaCase.yaml ? parseYaml(source) : JSON.parse(source);

    assert.ok(
      validate(value),
      `${schemaCase.fixturePath} must satisfy ${schemaCase.schemaPath}\n${formatSchemaErrors(validate.errors)}`,
    );
  }
});

test("application provider schema matches coordinate XOR combinations", async () => {
  const schema = (await readJson(
    "schemas/application-image-providers.schema.json",
  )) as AnySchema;
  const validate = new Ajv2020({ allErrors: true }).compile(schema);
  const baseProvider = {
    kind: "oci_registry",
    signing_key_env: "OCI_SIGNING_KEY",
    signing_password_env: "OCI_SIGNING_PASSWORD",
    token_env: "OCI_TOKEN",
    username_env: "OCI_USERNAME",
    verification_key_env: "OCI_VERIFICATION_KEY",
  };

  for (const coordinates of [
    { registry: "registry.example", repository_prefix: "example/platform" },
    {
      registry: "registry.example",
      repository_prefix_env: "OCI_REPOSITORY",
    },
    {
      registry_env: "OCI_REGISTRY",
      repository_prefix: "example/platform",
    },
    {
      registry_env: "OCI_REGISTRY",
      repository_prefix_env: "OCI_REPOSITORY",
    },
  ]) {
    assert.equal(
      validate({ providers: { release: { ...baseProvider, ...coordinates } } }),
      true,
      formatSchemaErrors(validate.errors),
    );
  }

  for (const coordinates of [
    { repository_prefix: "example/platform" },
    {
      registry: "registry.example",
      registry_env: "OCI_REGISTRY",
      repository_prefix: "example/platform",
    },
    { registry: "registry.example" },
    {
      registry: "registry.example",
      repository_prefix: "example/platform",
      repository_prefix_env: "OCI_REPOSITORY",
    },
  ]) {
    assert.equal(
      validate({ providers: { release: { ...baseProvider, ...coordinates } } }),
      false,
    );
  }
});

test("Rush toolchain fixture satisfies its strict root schema", async () => {
  const schema = (await readJson(
    "schemas/rush-toolchain.schema.json",
  )) as AnySchema;
  const validate = new Ajv2020({ allErrors: true }).compile(schema);
  const fixture = parseYaml(
    await readFile(
      path.join(testDirectory, "fixtures/rush-toolchain.yaml"),
      "utf8",
    ),
  );

  assert.equal(validate(fixture), true, formatSchemaErrors(validate.errors));
  for (const mutation of [
    { ...fixture, command: "curl" },
    { ...fixture, base_image: "node:24-bookworm-slim" },
    { ...fixture, platform: "linux/arm64" },
  ]) {
    assert.equal(validate(mutation), false);
  }
});

test("OCI package target schema requires a safe evidence target and normalized paths", async () => {
  const schema = (await readJson(
    "schemas/package-target.schema.json",
  )) as AnySchema;
  const ajv = new Ajv2020({ allErrors: true });
  const validate = ajv.compile(schema);
  const target = {
    artifact: {
      context: "apps/server",
      dockerfile: "apps/server/Dockerfile",
      image: "server",
      kind: "oci_image",
      platform: "linux/amd64",
      scan: { fail_on: ["high"] },
    },
    name: "server",
  };

  assert.equal(validate(target), true, formatSchemaErrors(validate.errors));
  for (const on_unknown of ["allow", "block", "ignore", "", false, null]) {
    const input = structuredClone(target);
    Object.assign(input.artifact.scan, { on_unknown });
    const supported = on_unknown === "allow" || on_unknown === "block";
    assert.equal(validate(input), supported);
    if (!supported)
      assert.throws(
        () => parsePackageTarget(JSON.stringify(input)),
        /on_unknown/,
      );
    else {
      const { artifact } = parsePackageTarget(JSON.stringify(input));
      assert.ok(artifact.kind === "oci_image");
      assert.equal(artifact.scan.on_unknown, on_unknown);
    }
  }

  for (const unsafeName of [".", "..", "nested/server", "nested\\server"]) {
    const value = structuredClone(target);
    value.name = unsafeName;
    assert.equal(
      validate(value),
      false,
      `OCI target name ${JSON.stringify(unsafeName)} must be rejected`,
    );
  }

  for (const [field, unsafePath] of [
    ["context", "apps/server/"],
    ["dockerfile", "apps/server/."],
    ["dockerfile", "apps/server/Dockerfile/"],
  ] as const) {
    const value = structuredClone(target);
    value.artifact[field] = unsafePath;
    assert.equal(
      validate(value),
      false,
      `OCI ${field} ${JSON.stringify(unsafePath)} must be rejected`,
    );
  }

  assert.equal(
    validate({
      artifact: { kind: "directory", path: "apps/server/dist" },
      name: "nested/server",
    }),
    true,
    formatSchemaErrors(validate.errors),
  );
});

test("released v0.8.0 schema snapshots remain byte-immutable", async () => {
  const expectedDigests: Record<string, string> = {
    "application-image-providers.schema.json":
      "87b2d40f02729f2ca3856936eabd27499439dfbff69991da9443d09d3e863b3e",
    "deploy-services-mesh.schema.json":
      "51008a4ec3792f0c1837fb96aa9d8fc0133ff46c5b111460491ddf362a054377",
    "deploy-target.schema.json":
      "993f198da25fe0ebaecfa49fabf8aaa0f0b1d7f09ca54c63672e44f407f20556",
    "npm-release.schema.json":
      "0d61b701788aea978a266463861c37bdf3a008669bc01f271c657470717ca8c4",
    "package-manifest.schema.json":
      "1e96db402f755c03300378d71936bafdb10da2b8cc781ee515623d51aeb7bab8",
    "package-target.schema.json":
      "14872ba6b87bce53efd36b902edb2c339eaa32a107a5ffad573f0ad8cf8b456d",
    "rush-cache-providers.schema.json":
      "422f0566a72fe3f3da84803d4946b747b6ac184cec7f4528754126ac6a00e3dc",
    "toolchain-image-providers.schema.json":
      "fc096a9ae0d15fc8888021acd5b6249b2939461a3d7552c8731ebabf99aeb98b",
    "validation-target.schema.json":
      "c6ccb72799c2ee0faf584bc1612b1bfd62ff75703b52bdaaf0915780f9a2e707",
  };
  const snapshotNames = (await readdir(path.join(repoRoot, "schemas/v0.8.0")))
    .filter((entry) => entry.endsWith(".schema.json"))
    .sort();

  assert.deepEqual(snapshotNames, Object.keys(expectedDigests).sort());

  for (const schemaName of snapshotNames) {
    const contents = await readFile(
      path.join(repoRoot, "schemas/v0.8.0", schemaName),
    );
    assert.equal(
      createHash("sha256").update(contents).digest("hex"),
      expectedDigests[schemaName],
      `${schemaName} must remain byte-identical to the released v0.8.0 snapshot`,
    );
  }
});

test("released v0.8.1 schema snapshots remain byte-immutable", async () => {
  const expectedDigests: Record<string, string> = {
    "application-image-providers.schema.json":
      "1a7c65eff5e47e52fa90554add5af10736a6deacc3472773f290673ff42d35c5",
    "deploy-services-mesh.schema.json":
      "74702820f5be65ed94a533f8d830fd17061254f42c2bb90d9596fdb34d3ce42c",
    "deploy-target.schema.json":
      "4d51fd7c98f95867f38d655c4192383eb0fa47ad3d714699e516b15356ec8ef4",
    "npm-release.schema.json":
      "e2c879ebb7b9bf6e31f25f6a95340c00272728624f9469e485e5e43758f620d7",
    "package-manifest.schema.json":
      "1d2ff5771be9150d322249316567592a8ffe15ce7ef1690c16b1483f50097425",
    "package-target.schema.json":
      "00bc0dad0f6b878878146ee7241238e93a2b3ade92111d82a112cead358a66fd",
    "rush-cache-providers.schema.json":
      "576a27b5de68c7e500cb71c476b25a6b260842190f86117dcff3876cc25b9f2c",
    "toolchain-image-providers.schema.json":
      "f4c5fdf204ed97789aa1256537b05ccaed4b222defe921c30ce67ab45d93d5c2",
    "validation-target.schema.json":
      "f4e9d7bdd6fc37392ad4ee964cdb37c0ac4193db4574c52de2c8f89fde84450a",
  };
  const snapshotNames = (await readdir(path.join(repoRoot, "schemas/v0.8.1")))
    .filter((entry) => entry.endsWith(".schema.json"))
    .sort();

  assert.deepEqual(snapshotNames, Object.keys(expectedDigests).sort());

  for (const schemaName of snapshotNames) {
    const contents = await readFile(
      path.join(repoRoot, "schemas/v0.8.1", schemaName),
    );
    assert.equal(
      createHash("sha256").update(contents).digest("hex"),
      expectedDigests[schemaName],
      `${schemaName} must remain byte-identical to the released v0.8.1 snapshot`,
    );
  }
});

test("released v0.9.0 schema snapshots remain byte-immutable", async () => {
  const expectedDigests: Record<string, string> = {
    "application-image-providers.schema.json":
      "47936098454afbfc31bee4dbfd036c2c8fcb2e26ee58663ca3044003dbe20bdf",
    "deploy-services-mesh.schema.json":
      "10ad5614b4e7a2b743440a82bf3a65191770da2a115a18846716b8b300f30547",
    "deploy-target.schema.json":
      "bc81dcd4558a24f0f0ee8e959f323a576a1bf3ffc2586dc8ed0970b63ec86663",
    "npm-release.schema.json":
      "7ab1872347b124510e60b31d581728031566ecf8a1ad816b2557db13355cff10",
    "package-manifest.schema.json":
      "eceb63524a87cf2d3f88d76c38128423b3d6947c2741280e26142c49be1de757",
    "package-target.schema.json":
      "6f0f3232a64679161db8119b937941750e2fe855b9506adf30f42fcfac450733",
    "rush-cache-providers.schema.json":
      "2909539df502c058b22ba2cd71fba3a5e6adffb54b1cbffb8e9db6098ab5f1fd",
    "rush-toolchain.schema.json":
      "9295e0dc513be186ea9fe7c1e8dd22835171da4b5b8ef49f805e4c07f5c624d2",
    "toolchain-image-providers.schema.json":
      "3872b6aaf4d607638746f07fafd5e8fd2b9faf5f0586b4fc973323c479aee922",
    "validation-target.schema.json":
      "7e8f9f914082629a1e0553706b3dced73d5dcd84ac572ff893212876f8ea29d5",
  };
  const snapshotNames = (await readdir(path.join(repoRoot, "schemas/v0.9.0")))
    .filter((entry) => entry.endsWith(".schema.json"))
    .sort();

  assert.deepEqual(snapshotNames, Object.keys(expectedDigests).sort());

  for (const schemaName of snapshotNames) {
    const contents = await readFile(
      path.join(repoRoot, "schemas/v0.9.0", schemaName),
    );
    assert.equal(
      createHash("sha256").update(contents).digest("hex"),
      expectedDigests[schemaName],
      `${schemaName} must remain byte-identical to the released v0.9.0 snapshot`,
    );
  }
});

test("the complete v0.9.1 schema snapshot remains byte-immutable", async () => {
  const dir = path.join(repoRoot, "schemas/v0.9.1");
  const sum = createHash("sha256");
  for (const name of (await readdir(dir)).sort()) {
    const digest = createHash("sha256")
      .update(await readFile(path.join(dir, name)))
      .digest("hex");
    sum.update(digest + "  schemas/v0.9.1/" + name + "\n");
  }
  assert.equal(
    sum.digest("hex"),
    "c5c6c58790fd52c27e8ec68bd7bf1a8bb9aac7f1a2acce18e2607b152142d66c",
  );
});

test("the v0.10.2 and v0.11.0 schemas stay immutable", async () => {
  const rootNames = (
    await readdir(path.join(repoRoot, "schemas"), {
      withFileTypes: true,
    })
  )
    .filter((entry) => entry.isFile() && entry.name.endsWith(".schema.json"))
    .map((entry) => entry.name)
    .sort();
  const snapshotNames = (await readdir(path.join(repoRoot, "schemas/v0.10.2")))
    .filter((entry) => entry.endsWith(".schema.json"))
    .sort();

  const releasedNames = rootNames.filter(
    (name) => name !== "rush-test-services.schema.json",
  );
  assert.deepEqual(snapshotNames, releasedNames);
  assert.deepEqual(
    (await readdir(path.join(repoRoot, "schemas/v0.11.0"))).sort(),
    releasedNames,
  );
  const sum = createHash("sha256");
  const v011Sum = createHash("sha256");
  for (const schemaName of releasedNames) {
    const rootSchema = await readFile(
      path.join(repoRoot, "schemas", schemaName),
      "utf8",
    );
    const snapshotSchema = await readFile(
      path.join(repoRoot, "schemas/v0.10.2", schemaName),
      "utf8",
    );
    const digest = createHash("sha256").update(snapshotSchema).digest("hex");
    sum.update(digest + "  schemas/v0.10.2/" + schemaName + "\n");
    const releasedSchema = await readFile(
      path.join(repoRoot, "schemas/v0.11.0", schemaName),
      "utf8",
    );
    const v011Digest = createHash("sha256")
      .update(releasedSchema)
      .digest("hex");
    v011Sum.update(v011Digest + "  schemas/v0.11.0/" + schemaName + "\n");
    if (schemaName !== "rush-toolchain.schema.json") {
      assert.equal(
        releasedSchema,
        rootSchema.replace("/schemas/", "/schemas/v0.11.0/"),
      );
    }
    if (
      schemaName !== "package-target.schema.json" &&
      schemaName !== "rush-toolchain.schema.json"
    ) {
      assert.equal(
        snapshotSchema.replace("/schemas/v0.10.2/", "/schemas/"),
        rootSchema,
        `${schemaName} must differ only by the immutable v0.10.2 $id`,
      );
    }
  }
  assert.equal(
    sum.digest("hex"),
    "347807068f0ce477f4706fd93b01a6d69f59a15be644752af91da4ab247446ab",
  );
  assert.equal(
    v011Sum.digest("hex"),
    "e9d4400f867731f9e2829ef773363b687aaacfbd747e84fa0a3b1a4845c034a8",
  );
});

test("the v0.12.0 schema snapshot retains its released filenames and bytes", async () => {
  const dir = "schemas/v0.12.0";
  const sum = createHash("sha256");
  for (const name of (await readdir(path.join(repoRoot, dir))).sort()) {
    const file = dir + "/" + name;
    const hash = createHash("sha256").update(await readFile(path.join(repoRoot, file))).digest("hex");
    sum.update(hash + "  " + file + "\n");
  }
  assert.equal(sum.digest("hex"), "f9f527d28f7ec0702a67b3e31a27fb6d81624171f10837d891aa62e76a7a3be0");
});

test("the complete v0.13.0 schema snapshot matches the root contract except for its IDs", async () => {
  const entries = (await readdir(path.join(repoRoot, "schemas")))
    .filter((n) => n.endsWith(".schema.json"))
    .sort();
  assert.deepEqual(
    (await readdir(path.join(repoRoot, "schemas/v0.13.0"))).sort(),
    entries,
  );
  for (const name of entries) {
    const root = await readFile(path.join(repoRoot, "schemas", name), "utf8");
    const copy = await readFile(
      path.join(repoRoot, "schemas/v0.13.0", name),
      "utf8",
    );
    const rootId = JSON.parse(root).$id as string;
    assert.ok(rootId.endsWith("/schemas/" + name));
    assert.equal(
      copy,
      root.replace(rootId, rootId.replace("/schemas/", "/schemas/v0.13.0/")),
    );
  }
});

test("Package schema and parser agree on explicit OCI-only delivery in YAML", async () => {
  const ajv = new Ajv2020();
  const current = ajv.compile(
    (await readJson("schemas/package-target.schema.json")) as AnySchema,
  );
  const released = ajv.compile(
    (await readJson("schemas/v0.10.2/package-target.schema.json")) as AnySchema,
  );
  const oci = [
    "artifact:",
    "  kind: oci_image",
    "  context: apps/server",
    "  dockerfile: apps/server/Dockerfile",
    "  image: platform/server",
    "  platform: linux/amd64",
    "  scan:",
    "    fail_on: [high, critical]",
  ].join("\n");
  const directory = "artifact: { kind: directory, path: dist }";
  const archive =
    "artifact: { kind: rush_deploy_archive, project: server, scenario: server, output: out }";
  for (const artifact of [oci, directory, archive]) {
    const unmarked = `name: server\n${artifact}\n`;
    const marked = unmarked + "delivery: package_only\n";
    assert.equal(current(parseYaml(unmarked)), true);
    assert.equal(released(parseYaml(unmarked)), true);
    assert.equal(
      Object.hasOwn(parsePackageTarget(unmarked), "delivery"),
      false,
    );
    assert.equal(released(parseYaml(marked)), false);
    assert.equal(current(parseYaml(marked)), artifact === oci);
    if (artifact === oci) {
      assert.deepEqual(parsePackageTarget(marked), {
        ...parsePackageTarget(unmarked),
        delivery: "package_only",
      });
    } else {
      assert.throws(() => parsePackageTarget(marked), /requires an oci_image/);
    }
  }
  for (const value of [
    "",
    "null",
    "package-only",
    "managed",
    "true",
    "42",
    "[package_only]",
    "{}",
  ]) {
    const yaml = `name: server\n${oci}\ndelivery: ${value}\n`;
    assert.equal(current(parseYaml(yaml)), false, value);
    assert.throws(
      () => parsePackageTarget(yaml),
      /delivery must be package_only/,
    );
  }
  const misspelled = `name: server\n${oci}\ndelivry: package_only\n`;
  assert.equal(current(parseYaml(misspelled)), false);
  assert.throws(
    () => parsePackageTarget(misspelled),
    /unsupported field: delivry/,
  );
  for (const name of [
    "--all",
    "prototype",
    ...Object.getOwnPropertyNames(Object.prototype),
  ]) {
    const managed = `name: ${JSON.stringify(name)}\n${oci}\n`;
    const explicit = managed + "delivery: package_only\n";
    assert.equal(current(parseYaml(managed)), true, name);
    assert.equal(parsePackageTarget(managed).name, name);
    assert.equal(current(parseYaml(explicit)), false, name);
    assert.throws(
      () => parsePackageTarget(explicit),
      /not eligible for explicit selection/,
    );
  }
});

test("deploy target schema reserves framework-owned output names", async () => {
  const schema = (await readJson(
    "schemas/deploy-target.schema.json",
  )) as AnySchema;
  const ajv = new Ajv2020({ allErrors: true });
  const validate = ajv.compile(schema);
  const reservedNames = [
    "ARTIFACT_PATH",
    "ARTIFACT_KIND",
    "ARTIFACT_IMAGE_NAME",
    "ARTIFACT_IMAGE_REFERENCE",
    "ARTIFACT_IMAGE_REPOSITORY",
    "ARTIFACT_IMAGE_DIGEST",
    "ARTIFACT_IMAGE_PLATFORMS_JSON",
    "ARTIFACT_SOURCE_REVISION",
    "ARTIFACT_EVIDENCE_DIR",
    "ARTIFACT_FUTURE_NAME",
    "GIT_SHA",
    "DRY_RUN",
  ];

  for (const name of reservedNames) {
    const runtimes = [
      { image: "node:24-bookworm-slim", pass_env: [name] },
      {
        image: "node:24-bookworm-slim",
        map_env: { [name]: "SAFE_SOURCE" },
      },
      { env: { [name]: "value" }, image: "node:24-bookworm-slim" },
      {
        dry_run_defaults: { [name]: "value" },
        image: "node:24-bookworm-slim",
      },
      {
        image: "node:24-bookworm-slim",
        required_host_env: [name],
      },
      {
        file_mounts: [{ source_var: name, target: "/run/value" }],
        image: "node:24-bookworm-slim",
      },
    ];

    for (const runtime of runtimes) {
      assert.equal(
        validate({
          deploy_script: "deploy/server.sh",
          name: "server",
          runtime,
        }),
        false,
        `${name} must be rejected from ${JSON.stringify(runtime)}`,
      );
    }
  }

  assert.equal(
    validate({
      deploy_script: "deploy/server.sh",
      name: "server",
      runtime: {
        image: "node:24-bookworm-slim",
        map_env: { PROJECT_GIT_SHA: "GIT_SHA" },
      },
    }),
    true,
    formatSchemaErrors(validate.errors),
  );

  for (const target of [
    "/",
    "/workspace",
    "/workspace/.dagger",
    "/workspace/.dagger/runtime",
    "/workspace/.dagger/runtime/evidence",
    "/workspace/.dagger/runtime/evidence/server/scan.json",
    ".dagger",
    ".dagger/runtime",
    ".dagger/runtime/evidence",
    ".dagger/runtime/evidence/server/scan.json",
  ]) {
    assert.equal(
      validate({
        deploy_script: "deploy/server.sh",
        name: "server",
        runtime: {
          file_mounts: [{ source: "credential.json", target }],
          image: "node:24-bookworm-slim",
        },
      }),
      false,
      `unsafe file mount target ${JSON.stringify(target)} must be rejected`,
    );
  }

  for (const target of [
    "/tmp\\credential.json",
    "/tmp//credential.json",
    "/tmp/../credential.json",
  ]) {
    assert.equal(
      validate({
        deploy_script: "deploy/server.sh",
        name: "server",
        runtime: {
          file_mounts: [{ source: "credential.json", target }],
          image: "node:24-bookworm-slim",
        },
      }),
      true,
      `non-colliding legacy mount target ${JSON.stringify(target)} must remain schema-compatible: ${formatSchemaErrors(validate.errors)}`,
    );
  }
});

test("package manifest schema preserves filesystem target keys and rejects unsafe OCI evidence paths", async () => {
  const schema = (await readJson(
    "schemas/package-manifest.schema.json",
  )) as AnySchema;
  const ajv = new Ajv2020({ allErrors: true });
  const validate = ajv.compile(schema);
  const digest = `sha256:${"a".repeat(64)}`;
  const repository = "registry.example/example/server";
  const manifest = {
    artifacts: {
      server: {
        digest,
        evidence: {
          provenance: {
            digest,
            format: "slsa-provenance-v1",
            path: ".dagger/runtime/evidence/server/provenance.json",
            subject_digest: digest,
          },
          sbom: {
            digest,
            format: "spdx-json",
            path: ".dagger/runtime/evidence/server/sbom.spdx.json",
            subject_digest: digest,
          },
          scan: {
            digest,
            path: ".dagger/runtime/evidence/server/scan.json",
            policy: ["high", "critical"],
            result: "passed",
            scanner: "grype-0.116.1",
          },
          signature: {
            kind: "sigstore",
            reference: `${repository}@${digest}`,
            verified: true,
          },
        },
        image: "server",
        kind: "oci_image",
        platforms: ["linux/amd64"],
        reference: `${repository}@${digest}`,
        repository,
        source_revision: "0123456789abcdef0123456789abcdef01234567",
        status: "published",
      },
    },
    schema_version: "rush-delivery-package-manifest/v2",
  };

  assert.equal(validate(manifest), true, formatSchemaErrors(validate.errors));
  const prior = new Ajv2020().compile(
    (await readJson(
      "schemas/v0.9.1/package-manifest.schema.json",
    )) as AnySchema,
  );
  assert.equal(prior(manifest), true);
  for (const on_unknown of ["allow", "block", "ignore", null]) {
    const extended = structuredClone(manifest);
    Object.assign(extended.artifacts.server.evidence.scan, { on_unknown });
    assert.equal(validate(extended), on_unknown === "allow");
    assert.equal(prior(extended), false);
  }

  assert.equal(
    validate({
      artifacts: {
        "legacy/filesystem-target": {
          deploy_path: "apps/web/dist",
          kind: "directory",
          path: "apps/web/dist",
        },
      },
      schema_version: "rush-delivery-package-manifest/v2",
    }),
    true,
    formatSchemaErrors(validate.errors),
  );

  for (const unsafeTarget of [
    "",
    ".",
    "..",
    "nested/server",
    "nested\\server",
  ]) {
    const value = structuredClone(manifest) as {
      artifacts: Record<string, unknown>;
    };
    value.artifacts[unsafeTarget] = value.artifacts.server;
    delete value.artifacts.server;

    assert.equal(
      validate(value),
      false,
      `OCI artifact target ${JSON.stringify(unsafeTarget)} must be rejected`,
    );
  }

  for (const unsafePath of [
    ".dagger/runtime/evidence/../server/sbom.spdx.json",
    ".dagger/runtime/evidence/./sbom.spdx.json",
    ".dagger/runtime/evidence/server//sbom.spdx.json",
    ".dagger/runtime/evidence/server/../sbom.spdx.json",
    ".dagger\\runtime\\evidence\\server\\sbom.spdx.json",
    ".dagger/runtime/evidence/server/sbom file.spdx.json",
    ".dagger/runtime/evidence/server/sbom.spdx.json/",
  ]) {
    const value = structuredClone(manifest);
    value.artifacts.server.evidence.sbom.path = unsafePath;

    assert.equal(
      validate(value),
      false,
      `evidence path ${JSON.stringify(unsafePath)} must be rejected`,
    );
  }

  for (const [document, unsafeFormat] of [
    ["provenance", "spdx-json"],
    ["sbom", "slsa-provenance-v1"],
  ] as const) {
    const value = structuredClone(manifest);
    value.artifacts.server.evidence[document].format = unsafeFormat;

    assert.equal(
      validate(value),
      false,
      `${document} format ${JSON.stringify(unsafeFormat)} must be rejected`,
    );
  }

  for (const field of ["deploy_path", "path"] as const) {
    const value = {
      artifacts: {
        webapp: {
          deploy_path: "apps/web/dist",
          kind: "directory",
          path: "apps/web/dist",
        },
      },
      schema_version: "rush-delivery-package-manifest/v2",
    };
    value.artifacts.webapp[field] += "/";

    assert.equal(
      validate(value),
      false,
      `filesystem artifact ${field} with a trailing slash must be rejected`,
    );
  }
});
