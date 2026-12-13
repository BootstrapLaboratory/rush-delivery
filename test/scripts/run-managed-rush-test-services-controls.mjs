// Phase 3 local experiment, not a module entrypoint. Invoke via dagger run.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { registerHooks } from "node:module";
import {
  prepareConsumer,
  fingerprint,
  dependency,
} from "./lib/rush-consumer-fixture.mjs";
import { managed, worker, root } from "./lib/rush-entrypoint-fixture.mjs";

registerHooks({
  resolve(name, ctx, next) {
    return name === "@dagger.io/dagger"
      ? {
          url: new URL("../../clients/dagger/core.js", import.meta.url).href,
          shortCircuit: true,
        }
      : next(name, ctx);
  },
});
const { connection, dag } = await import("../../clients/dagger/core.js");
const { prepareRushContainer, installRush } =
  await import("../../src/rush/container.ts");
const { buildRushLifecycleSteps } =
  await import("../../src/rush/rush-command-plan.ts");
const pgPin =
  "postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7";
const redisPin =
  "redis:7-bookworm@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738";
const roles = ["control", "execution", "tracker", "repository"];
const urls = [
  "CONTROL_PLANE_TEST_DATABASE_URL",
  "DATABASE_URL",
  "GITLAB_TRACKER_ADAPTER_DATABASE_URL",
  "GITLAB_REPOSITORY_ADAPTER_DATABASE_URL",
];
const init =
  `#!/bin/bash
set -eu
` +
  roles
    .map(
      (role, i) => `psql -Xq -v ON_ERROR_STOP=1 --username postgres <<'SQL'
\\getenv pw APP_${i}
CREATE ROLE ${role} LOGIN PASSWORD :'pw' ${i === 1 ? "CREATEDB" : "NOCREATEDB"};
CREATE DATABASE ${role} OWNER ${role};
REVOKE CONNECT ON DATABASE ${role} FROM PUBLIC;
SQL`,
    )
    .join("\n");
const redisStart = `umask 077
test "$(id -u)" = "$(id -u redis)"
printf 'requirepass %s\\nsave ""\\n' "$REDISCLI_AUTH" > /tmp/rd-redis.conf
test "$(stat -c '%u:%a' /tmp/rd-redis.conf)" = "$(id -u):600"
exec redis-server /tmp/rd-redis.conf`;
const logsOnly = process.argv[2] === "--logs-only";
assert.ok(process.argv.length === (logsOnly ? 3 : 2), "expected [--logs-only]");
const f = prepareConsumer("fresh");
const read = (p) => JSON.parse(fs.readFileSync(path.join(f.repo, p)));
let stage = "setup";
const note = (s) => {
  stage = s;
  console.log("Phase 3: " + s);
};
const random = () => randomBytes(24).toString("hex");
async function checkFailureLogs(clean, test) {
  note("parallel failing Rush operations and bounded private log matrix");
  const fail = await clean
    .withEnvVariable("RD_TEST_MODE", "fail")
    .withEnvVariable("RD_RUN_ID", random())
    .withExec(
      [
        "sh",
        "-c",
        'umask 077; "$@" >/tmp/rush-summary 2>&1; rc=$?; node ci/log-controls.cjs "$rc"; exit "$rc"',
        "test",
        test.command,
        ...test.args,
      ],
      { expect: "ANY" },
    )
    .sync();
  assert.equal(await fail.exitCode(), 1);
  assert.ok((await fail.stdout()).trimEnd() === "RD_PHASE3_LOG_MATRIX_OK");
  assert.ok((await fail.stderr()) === "");
  console.log(
    "10 log cases passed: combined + stderr; Rush failure exit 1 preserved.",
  );
}
try {
  // Keep the existing 3-project lockfile/selection; omit unrelated Python
  // identity installation hooks and install only the two fixture clients.
  const rush = read("rush.json");
  delete rush.eventHooks;
  f.write("rush.json", JSON.stringify(rush));
  f.write(
    ".dagger/toolchains/rush.yaml",
    fs.readFileSync(
      path.join(root, "test/fixtures/rush-toolchain-run-as.yaml"),
    ),
  );
  const commands = read("common/config/rush/command-line.json");
  commands.commands.find((c) => c.name === "test").enableParallelism = true;
  f.write("common/config/rush/command-line.json", JSON.stringify(commands));
  f.write(
    "ci/p3.cjs",
    fs.readFileSync(
      new URL("./lib/managed-test-services-probe.cjs", import.meta.url),
    ),
  );
  f.write(
    "ci/log-controls.cjs",
    fs.readFileSync(
      new URL("./lib/managed-test-log-controls.cjs", import.meta.url),
    ),
  );
  for (const p of [managed, worker, dependency]) {
    const file = "apps/" + p + "/package.json",
      pkg = read(file);
    pkg.scripts = {
      build: 'node -e "void 0"',
      lint: 'node -e "void 0"',
      test: 'node ../../ci/p3.cjs "${RD_TEST_MODE:-test}"',
      verify: "node ../../ci/p3.cjs verify",
    };
    f.write(file, JSON.stringify(pkg));
  }
  f.commit();
  const before = fingerprint(f.repo);
  await connection(async () => {
    assert.equal(await dag.version(), "v1.0.0-beta.32+1a5c6d85");
    const project = dag.host().directory(f.repo);
    const toolchain = await prepareRushContainer(project);
    const prepared = logsOnly
      ? toolchain
      : toolchain
          .withUser("0:0")
          .withExec([
            "sh",
            "-ec",
            "apt-get update -qq && apt-get install -y --no-install-recommends postgresql-client redis-tools",
          ])
          .withUser("1001:1002");
    const [build, lint, test, verify] = buildRushLifecycleSteps([
      managed,
      worker,
    ]);
    const run = (c, s) => c.withExec([s.command, ...s.args], { expand: false });
    note("install/build/lint");
    if (logsOnly) {
      return checkFailureLogs(
        run(run(installRush(prepared), build), lint),
        test,
      );
    }
    const sharedCache = dag.cacheVolume("phase3-control-" + random());
    const pre = await run(
      run(
        installRush(prepared)
          .withMountedCache("/fixture-cache", sharedCache, {
            owner: "1001:1002",
          })
          .withEnvVariable("PUBLIC_LABEL", "synthetic-build-only"),
        build,
      ),
      lint,
    ).sync();
    const clean = pre
      .withoutMount("/fixture-cache")
      .withoutEnvVariable("PUBLIC_LABEL");
    const readiness = (c, command) =>
      c.withDockerHealthcheck(["timeout", "6", "sh", "-ec", command], {
        timeout: "1s",
        interval: "1s",
        retries: 2,
      });
    const passes = async () => {
      const id = random(),
        secrets = roles.map(random),
        redisPass = random();
      const secret = (key, v) => dag.setSecret("phase3-" + id + "-" + key, v);
      let pg = dag
        .container()
        .from(pgPin)
        .withNewFile("/docker-entrypoint-initdb.d/10-apps.sh", init, {
          permissions: 0o755,
        })
        .withSecretVariable("POSTGRES_PASSWORD", secret("admin", random()));
      for (const [i, v] of secrets.entries())
        pg = pg.withSecretVariable("APP_" + i, secret("role" + i, v));
      const redis = dag
        .container()
        .from(redisPin)
        .withUser("redis")
        .withSecretVariable("REDISCLI_AUTH", secret("redis", redisPass));
      const owned = [];
      try {
        const db = await readiness(
          pg,
          "until pg_isready -qh 127.0.0.1; do sleep .2; done",
        )
          .withExposedPort(5432)
          .asService({ useEntrypoint: true, args: ["postgres"] })
          .start();
        owned.push(db);
        const cache = await readiness(
          redis,
          'export REDISCLI_AUTH="$(sed -n \'s/^requirepass //p\' /tmp/rd-redis.conf)"; test -n "$REDISCLI_AUTH"; test "$(redis-cli --raw -e ping)" = PONG',
        )
          .withExposedPort(6379)
          .asService({ args: ["sh", "-ec", redisStart] })
          .start();
        owned.push(cache);
        let client = clean
          .withEnvVariable("RD_RUN_ID", id)
          .withMountedTemp("/fixture-cache")
          .withServiceBinding("pg", db)
          .withServiceBinding("cache", cache)
          .withSecretVariable(
            "FIXTURE_REDIS",
            secret("redis-url", "redis://:" + redisPass + "@cache:6379/15"),
          );
        for (const [i, r] of roles.entries())
          client = client.withSecretVariable(
            urls[i],
            secret(
              "url" + i,
              "postgresql://" + r + ":" + secrets[i] + "@pg:5432/" + r,
            ),
          );
        // Every secret-bearing child keeps its raw output inside the test branch.
        const evaluated = await client
          .withExec(
            [
              "sh",
              "-c",
              'umask 077; exec "$@" >/tmp/probe-log 2>&1',
              "test",
              test.command,
              ...test.args,
            ],
            { expect: "ANY" },
          )
          .sync();
        if ((await evaluated.exitCode()) !== 0) {
          const log = await evaluated.file("/tmp/probe-log").contents();
          throw new Error(
            "test gate refused " +
              (log.match(/p3\.cjs:\d+/)?.[0] ?? "operation"),
          );
        }
        assert.equal(
          await evaluated.file("apps/" + managed + "/.test-write").contents(),
          "private-fixture",
        );
      } finally {
        const results = await Promise.allSettled(owned.map((s) => s.stop()));
        assert.ok(
          results.every((x) => x.status === "fulfilled"),
          "stop failed",
        );
      }
    };
    note("two concurrent selected tests, disposable PG/Redis");
    const results = await Promise.allSettled([passes(), passes()]);
    for (const r of results) if (r.status === "rejected") throw r.reason;
    note("verify from clean post-lint branch");
    await run(pre.withEnvVariable("RD_CHECK_ID", random()), verify).sync();
    note("readiness refusal and deadline");
    const baseRedis = dag
      .container()
      .from(redisPin)
      .withUser("redis")
      .withEnvVariable("RD_CHECK_ID", random());
    // The test waits for a successful application PING before rejecting:
    // the refusal must not be confused with a closed port or missing binary.
    for (const [command, code] of [
      [
        'until [ "$(redis-cli --raw ping)" = PONG ]; do sleep .2; done; exit 37',
        37,
      ],
      ["timeout 1 sleep 9", 124],
    ]) {
      const service = readiness(baseRedis, command)
        .withExposedPort(6379)
        .asService({ args: ["redis-server", "--save", ""] });
      try {
        await assert.rejects(service.start(), (e) =>
          String(e.message).includes("exit code: " + code),
        );
      } finally {
        await service.stop();
      }
    }
    note("initialization failure");
    const broken = dag
      .container()
      .from(pgPin)
      .withSecretVariable(
        "POSTGRES_PASSWORD",
        dag.setSecret("phase3-init-" + random(), random()),
      )
      .withNewFile(
        "/docker-entrypoint-initdb.d/10-refuse.sh",
        "#!/bin/sh\nexit 41\n",
        { permissions: 0o755 },
      )
      .withExposedPort(5432)
      .asService({ args: ["postgres"], useEntrypoint: true });
    try {
      await assert.rejects(broken.start(), (e) =>
        /(?:exit (?:status|code):? |exited: )41\b/.test(String(e.message)),
      );
    } finally {
      await broken.stop();
    }
    note("cancel an active Redis lease; peer remains reachable");
    // Cancel cooperatively after a real endpoint is ready. This is not a
    // simulation of SIGKILL, runner loss or engine garbage collection.
    const lease = () =>
      baseRedis
        .withEnvVariable("LEASE", random())
        .withExposedPort(6379)
        .asService({ args: ["redis-server", "--save", ""] });
    const inspect = async (host) => {
      const probe = await baseRedis
        .withEnvVariable("OBSERVATION", random())
        .withExec(["timeout", "3", "redis-cli", "-h", host, "--raw", "PING"], {
          expect: "ANY",
        })
        .sync();
      const rc = await probe.exitCode();
      if (rc === 0) assert.equal((await probe.stdout()).trim(), "PONG");
      return rc;
    };
    const peer = lease(),
      cancelled = lease(),
      abort = new AbortController();
    try {
      await peer.start();
      const peerHost = await peer.hostname();
      let cancelledHost;
      const exercise = async () => {
        try {
          await cancelled.start();
          cancelledHost = await cancelled.hostname();
          assert.notEqual(cancelledHost, peerHost);
          assert.equal(await inspect(cancelledHost), 0);
          setImmediate(() => abort.abort());
          await new Promise((_, reject) =>
            abort.signal.addEventListener(
              "abort",
              () => reject(abort.signal.reason),
              { once: true },
            ),
          );
        } finally {
          await cancelled.stop();
        }
      };
      await assert.rejects(exercise(), { name: "AbortError" });
      assert.equal(await inspect(cancelledHost), 1);
      assert.equal(await inspect(peerHost), 0);
    } finally {
      await peer.stop();
    }
    await checkFailureLogs(clean, test);
  });
  assert.equal(fingerprint(f.repo), before);
  console.log("Independent controls passed; checkout unchanged.");
} catch (e) {
  // Never emit raw Dagger/Rush/DB errors or connection values.
  const msg = String(e?.message);
  const hint = msg.match(
    /p3\.cjs:\d+|permission denied|ENOENT|unexpected Rush log layout|operation not permitted|no space left|not found|ETARGET|deadline exceeded|stop failed|exit (?:code|status):? \d+/i,
  )?.[0];
  console.error("Control failed at " + stage + (hint ? " (" + hint + ")" : ""));
  process.exitCode = 1;
} finally {
  f.cleanup();
}
