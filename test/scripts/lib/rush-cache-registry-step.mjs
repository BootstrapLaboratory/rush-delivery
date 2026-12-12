import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import { dag, connection } from "../../../clients/dagger/core.js";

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
const { prepareRushWorkflowContainer, installRushWithCache } =
  await import("../../../src/rush/workflow-container.ts");
const { rushWorkflowToolchainSpec } =
  await import("../../../src/rush/container.ts");
const { parseRushToolchain } =
  await import("../../../src/rush-toolchain/parse.ts");
const { toolchainImageTag } =
  await import("../../../src/toolchain-images/spec.ts");
const { resolveToolchainImage } =
  await import("../../../src/toolchain-images/resolve.ts");
const {
  resolveRushInstallCache,
  publishResolvedRushInstallCache,
  installResolvedRushCache,
} = await import("../../../src/rush-cache/resolve.ts");
const { buildRushCacheSpec } = await import("../../../src/rush-cache/spec.ts");
const address = process.env.RD_CACHE_FIXTURE_ADDRESS,
  repository = process.env.RD_CACHE_FIXTURE_NAMESPACE,
  token = process.env.RD_CACHE_FIXTURE_TOKEN;
assert.match(address, /^127\.0\.0\.1:\d+$/);
assert.match(repository, /^fixture\/[0-9a-f]{20}$/);
assert.match(token, /^[0-9a-f]{40}$/);
const yaml = readFileSync(
  new URL("../../fixtures/rush-toolchain-run-as.yaml", import.meta.url),
  "utf8",
);
const base = parseRushToolchain(yaml).base_image;
const provider = {
  kind: "github_container_registry",
  registry: address,
  repository_env: "REPO",
  token_env: "TOKEN",
  username_env: "USER_NAME",
};
const config = {
  cache: { version: "401", paths: ["common/temp/node_modules"] },
  providers: { github: { ...provider, image_namespace: "install" } },
};
const step = process.argv[2];
const cases = {
  // uid, gid, expected input opaque marker, next marker, policy
  off: [1001, 1002, "", "off", "lazy"],
  legacy: [0, 0, "", "legacy", "lazy"],
  "a-miss-ro": [1001, 1002, "", "discard", "pull-or-build"],
  "a-cold": [1001, 1002, "", "first", "lazy"],
  "a-warm": [1001, 1002, "first", "second", "lazy"],
  "a-ro": [1001, 1002, "second", "discard", "pull-or-build"],
  "b-cold": [1001, 403, "", "other", "lazy"],
  "a-again": [1001, 1002, "second", "discard", "pull-or-build"],
  rollback: [0, 0, "legacy", "discard", "pull-or-build"],
  denied: [1001, 1002, "", "denied", "lazy"],
};
const bootstrapRef =
  address +
  "/" +
  repository +
  "/tools-403/rush-workflow:" +
  toolchainImageTag(rushWorkflowToolchainSpec(parseRushToolchain(yaml)));
const prefix = address + "/" + repository + "/install/rush-install";
await connection(async () => {
  if (step === "negative-reads") {
    // Deterministic SDK fault injection at the read boundary, not a live
    // registry simulation. No Dagger mutation is available to this probe.
    const options = {
      hostEnv: { REPO: repository, USER_NAME: "fixture", TOKEN: token },
      providers: config,
      provider: "github",
      policy: "lazy",
    };
    const rush = buildRushCacheSpec({ config: config.cache });
    const bootstrap = rushWorkflowToolchainSpec(parseRushToolchain(yaml));
    const originalWorkspace = dag.container();
    const lookups = [
      () => resolveRushInstallCache(originalWorkspace, rush, options),
      () => resolveToolchainImage(bootstrap, options),
    ];
    for (const lookup of lookups) {
      for (const reason of [
        "pull access denied",
        "failed to fetch anonymous token: 404 Not Found",
        "GET http://" + address + "/v2/test/blobs/sha256:0123: 404 Not Found",
        "unexpected status from GET request to http://" +
          address +
          "/health: 404 Not Found",
      ]) {
        let failure,
          reads = 0;
        const probe = {
          withRegistryAuth() {
            return this;
          },
          from(ref) {
            return {
              async sync() {
                reads++;
                failure = Error(
                  'failed to resolve image "' +
                    ref +
                    '" (platform: "linux/amd64"): ' +
                    reason,
                );
                throw failure;
              },
            };
          },
        };
        const containers = mock.method(dag, "container", () => probe);
        try {
          await assert.rejects(lookup, (e) => e === failure);
          assert.equal(reads, 1);
          assert.equal(
            containers.mock.callCount(),
            1,
            "no build or publish after a failed pull",
          );
        } finally {
          containers.mock.restore();
        }
      }
    }
    console.log(
      "Both lazy adapters propagated all injected read failures without fallback.",
    );
    return;
  }
  if (step === "real-install") {
    const example = fileURLToPath(
      new URL(
        "../../../examples/oci-application-image-rush-repo",
        import.meta.url,
      ),
    );
    const member = "common/temp/node_modules",
      marker = member + "/.cache/rd-registry-proof";
    const providers = {
      ...config,
      cache: { paths: [member, member + "/.cache"], version: "403" },
    };
    const spec = buildRushCacheSpec({
      config: providers.cache,
      identity: { uid: 1001, gid: 1002 },
    });
    const lookup = {
      provider: "github",
      providers,
      hostEnv: { REPO: repository, USER_NAME: "fixture", TOKEN: token },
    };
    const repo = dag
      .host()
      .directory(example, {
        exclude: [
          ".git",
          "**/node_modules",
          "common/temp",
          "**/dist",
          "**/.rush",
          "**/rush-logs",
        ],
      })
      .withNewFile(".dagger/toolchains/rush.yaml", yaml);
    const workspace = await prepareRushWorkflowContainer(repo, {
      toolchainImageProvider: "off",
    });
    const cold = await resolveRushInstallCache(workspace, spec, lookup);
    assert.equal(cold.cacheHit, false);
    const ticket = randomUUID();
    const installed = installResolvedRushCache(cold)
      .withExec(["mkdir", "-p", member + "/.cache"])
      .withExec([
        "sh",
        "-ec",
        'printf "%s" "$1" > "$2"',
        "marker",
        ticket,
        marker,
      ]);
    await publishResolvedRushInstallCache(installed, cold);
    const warm = await resolveRushInstallCache(workspace, spec, {
      ...lookup,
      policy: "pull-or-build",
    });
    assert.equal(warm.cacheHit, true);
    // Rush owns node_modules and may legitimately recreate it during install.
    // A real pre-install hook observes the input before Rush's recycler runs.
    const warmProject = {
      ...JSON.parse(await repo.file("rush.json").contents()),
      eventHooks: {
        preRushInstall: ["node common/scripts/check-restore.cjs"],
      },
    };
    const warmContainer = warm.container
      .withNewFile("/workspace/rush.json", JSON.stringify(warmProject), {
        owner: "1001:1002",
      })
      .withNewFile(
        "/workspace/common/scripts/check-restore.cjs",
        `const fs=require("node:fs"), p=${JSON.stringify(marker)};require("node:assert/strict").equal(fs.readFileSync(p,"utf8"),${JSON.stringify(ticket)});fs.writeFileSync(p,"restored");fs.writeFileSync("restore-receipt","ok");`,
      );
    const built = installResolvedRushCache({
      ...warm,
      container: warmContainer,
    }).withExec([
      "node",
      "common/scripts/install-run-rush.js",
      "build",
      "--to",
      "control-plane-api",
    ]);
    assert.equal(
      await built.file("/workspace/restore-receipt").contents(),
      "ok",
    );
    assert.equal(
      await built.exists("/run/rush-delivery-cache-input.tar.gz"),
      false,
    );
    assert.equal(
      await built
        .file("/workspace/apps/control-plane-api/dist/payload.txt")
        .contents(),
      await repo.file("apps/control-plane-api/src/payload.txt").contents(),
    );
    console.log(
      "Real Rush install, registry restore, second install and build passed.",
    );
    return;
  }
  if (step === "inspect") {
    const auth = () =>
      dag
        .container()
        .withRegistryAuth(address, "fixture", dag.setSecret("inspect", token));
    const bootstrap = auth().from(bootstrapRef);
    await bootstrap
      .withExec([
        "sh",
        "-ec",
        `test "$(id -u)" = 0 && ! getent passwd 1001 && test ! -e /home/rd-rush-1001 && test ! -e /workspace && test ! -e /run/rush-delivery-cache-output`,
      ])
      .sync();
    const scratch = mkdtempSync(path.join(tmpdir(), "rd-uid-inspect-"));
    try {
      const archive = path.join(scratch, "bootstrap.tar"),
        markers = path.join(scratch, "markers");
      writeFileSync(
        markers,
        [
          "token=" + token,
          "basic=" + Buffer.from("fixture:" + token).toString("base64"),
          "source=source-" + repository,
          "home=private-fixture-marker",
          "account=/home/rd-rush-1001",
        ].join("\n"),
        { mode: 0o600 },
      );
      await bootstrap.asTarball().export(archive);
      execFileSync(
        process.execPath,
        [
          fileURLToPath(
            new URL("../verify-oci-acceptance.mjs", import.meta.url),
          ),
          "--assert-image-protected-absent",
          archive,
          markers,
        ],
        { stdio: "pipe", timeout: 120000 },
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    for (const [image, expected] of [
      ["", "legacy"],
      ["-nonroot-v1-1001-1002", "second"],
      ["-nonroot-v1-1001-403", "other"],
    ]) {
      const cache = auth().from(prefix + image + ":" + config.cache.version);
      assert.deepEqual(
        (await cache.directory("/").entries()).map((entry) =>
          entry.replace(/\/$/, ""),
        ),
        ["rush-cache"],
      );
      assert.deepEqual(await cache.directory("/rush-cache").entries(), [
        "cache.tar.gz",
      ]);
      const archive = dag
        .container()
        .from(base)
        .withFile("/archive", cache.file("/rush-cache/cache.tar.gz"));
      const listing = await archive
        .withExec(["tar", "--numeric-owner", "-tvzf", "/archive"])
        .stdout();
      const files = await archive
        .withExec(["tar", "-tzf", "/archive"])
        .stdout();
      assert.deepEqual(files.trim().split("\n"), [
        "common/temp/node_modules/",
        "common/temp/node_modules/.pnpm/",
        "common/temp/node_modules/.pnpm/probe",
        "common/temp/node_modules/link",
      ]);
      assert.ok(
        listing
          .trim()
          .split("\n")
          .every((line) => /^\S+\s+0\/0\s/.test(line)),
      );
      assert.equal(
        await archive
          .withExec([
            "tar",
            "-xOzf",
            "/archive",
            "common/temp/node_modules/.pnpm/probe",
          ])
          .stdout(),
        expected,
      );
    }
    console.log("Inspected published bootstrap and all three cache archives.");
    return;
  }
  const [uid, gid, expected, next, policy] = cases[step];
  const metadata = yaml.replace("gid: 1002", "gid: " + gid);
  const ticket = randomUUID();
  let repo = dag
    .directory()
    .withNewFile(
      "common/scripts/install-run-rush.js",
      readFileSync(
        new URL("../../fixtures/rush-cache-install-probe.cjs", import.meta.url),
        "utf8",
      ),
    )
    .withNewFile(
      "fixture.json",
      JSON.stringify({
        uid,
        gid,
        expected,
        next,
        ticket,
        source: "source-" + repository,
      }),
    );
  if (uid) repo = repo.withNewFile(".dagger/toolchains/rush.yaml", metadata);
  const options = {
    hostEnv: {
      REPO: repository,
      USER_NAME: "fixture",
      TOKEN: step === "denied" ? "wrong" : token,
    },
    rushCacheProvider: step === "off" ? "off" : "github",
    rushCachePolicy: policy,
    rushCacheProviders: config,
    toolchainImageProvider:
      uid && step !== "off" && step !== "denied" ? "github" : "off",
    toolchainImagePolicy: step === "a-miss-ro" ? "pull-or-build" : "lazy",
    toolchainImageProviders: {
      providers: { github: { ...provider, image_namespace: "tools-403" } },
    },
  };
  const lines = [];
  const stderr = mock.method(console, "error", (...values) => lines.push(values.join(" ")));
  const stdout = mock.method(console, "log", () => {});
  try {
    const baseContainer = await prepareRushWorkflowContainer(repo, options);
    const install = async () =>
      (await installRushWithCache(repo, baseContainer, options))
        .file("/workspace/receipt")
        .contents();
    if (step === "denied") {
      // The reference itself contains :401; it is not evidence of rejection.
      await assert.rejects(install, /unauthorized|denied|forbidden/i);
      assert.ok(
        !lines.some((l) => /\[rush-cache\] (building|published)/.test(l)),
      );
    } else {
      assert.equal(await install(), ticket);
      const hit = Boolean(expected);
      assert.equal(
        lines.some((l) => l.startsWith("[rush-cache] using ")),
        hit,
      );
      assert.equal(
        lines.some((l) => l.startsWith("[rush-cache] published ")),
        step !== "off" && policy === "lazy",
      );
      if (options.toolchainImageProvider === "github") {
        assert.equal(
          lines.includes("[toolchain-images] using " + bootstrapRef),
          !["a-cold", "a-miss-ro"].includes(step),
        );
        assert.equal(
          lines.some((l) => l.startsWith("[toolchain-images] published ")),
          step === "a-cold",
        );
      }
    }
    assert.equal(stdout.mock.callCount(), 0, "registry diagnostics must not use stdout");
    assert.ok(!lines.join("\n").includes(token));
  } finally {
    stderr.mock.restore();
    stdout.mock.restore();
  }
  console.log("Rush registry control passed:", step);
});
