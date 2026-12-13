import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  bounded,
  assertAlwaysRuns,
  finishGate,
  type OwnedLease,
} from "./lifecycle.ts";
import {
  dag,
  ReturnType as Exit,
  type Directory,
  type Container,
  type Socket,
  type Platform,
} from "@dagger.io/dagger";
import type { Profile, TestService } from "./profile.ts";
import type { RushCommandStep } from "../rush/rush-command-plan.ts";
import { parseRushProjects } from "../metadata/rush-projects.ts";
import { EVIDENCE_HELPER } from "../application-images/evidence-hash.ts";
import { maxPackages, safeName } from "./diagnostic-protocol.mjs";

export type Gate = { profile: Profile; socket?: Socket; diagnostics?: Socket };
const socketPath = "/run/rush-delivery-test-engine.sock";
const quiet = { expand: false, disableDaggerInDagger: true } as const;

// Executed by the trusted Node toolchain, before repository tests. Only local
// inspect/ping requests; no Docker CLI, pull, auth, proxy or ambient endpoint.
const imageProbe = readFileSync(
  new URL("./inspect-images.mjs", import.meta.url),
  "utf8",
);
const testWrapper = readFileSync(
  new URL("./run-test.cjs", import.meta.url),
  "utf8",
);

async function reportFailure(
  clean: Container,
  run: Container,
  catalog: ReturnType<typeof parseRushProjects>,
  id: string,
  diagnostics?: Socket,
) {
  let reason = "rush-test";
  try {
    const raw = await run.stdout();
    const ids: unknown = JSON.parse(raw || "[]");
    if (
      !Array.isArray(ids) ||
      ids.length > maxPackages + 1 ||
      !ids.every((i) => Number.isSafeInteger(i) && i >= 0 && i < catalog.length)
    )
      throw Error();
    const projects = Array.from(new Set<number>(ids))
      .slice(0, maxPackages)
      .map((i) => catalog[i]);
    if (projects.length)
      reason +=
        " (test: " + projects.map((p) => p.packageName).join(", ") + ")";
    if (diagnostics) {
      // Separate pinned image, immutable snapshots, no source execution,
      // services, build env or credentials. Only this process gets the sink.
      const helpers = dag
        .currentModule()
        .source()
        .directory("src/test-services");
      const helper = dag
        .container()
        .from(EVIDENCE_HELPER)
        .withMountedDirectory("/before", clean.directory("/workspace"), {
          readOnly: true,
        })
        .withMountedDirectory("/after", run.directory("/workspace"), {
          readOnly: true,
        })
        .withMountedFile(
          "/helper/collect-diagnostics.mjs",
          helpers.file("collect-diagnostics.mjs"),
        )
        .withMountedFile(
          "/helper/diagnostic-protocol.mjs",
          helpers.file("diagnostic-protocol.mjs"),
        )
        .withMountedSecret(
          "/catalog.json",
          dag.setSecret(
            "rush-test-catalog-" + id,
            JSON.stringify({
              projects,
              run: id,
              limited: ids.length > maxPackages,
            }),
          ),
        )
        .withUnixSocket("/diagnostics.sock", diagnostics)
        .withExec(["node", "/helper/collect-diagnostics.mjs"], {
          ...quiet,
          expect: Exit.Any,
        });
      const received = await bounded(
        (async () => {
          const done = await helper.sync();
          return (
            (await done.exitCode()) === 0 &&
            (await done.stdout()) === "RD_PRIVATE_DIAGNOSTICS_ACCEPTED"
          );
        })(),
        20,
      );
      if (!received) throw Error();
    }
  } catch {
    if (diagnostics) reason += "; diagnostics-unavailable";
  }
  return reason;
}

async function makeService(
  repo: Directory,
  s: TestService,
  profile: Profile,
  id: string,
  passwords: Map<string, string>,
) {
  let base = dag
    .container({ platform: profile.platform as Platform })
    .from(s.image);
  const imageRoot = base.rootfs();
  for (const f of s.files ?? []) {
    const parts = f.mount.slice(1).split("/");
    for (let i = 1; i <= parts.length; i++) {
      const parent = parts.slice(0, i - 1).join("/") || ".";
      if (
        !(await imageRoot.directory(parent).entries()).some(
          (n) => n.replace(/\/$/, "") === parts[i - 1],
        )
      )
        break;
      const stat = await base.stat("/" + parts.slice(0, i).join("/"), {
        doNotFollowSymlinks: true,
      });
      if (
        !stat ||
        (await stat.fileType()) !==
          (i === parts.length ? "REGULAR" : "DIRECTORY")
      )
        throw Error();
    }
    base = base.withMountedFile(
      f.mount,
      repo.file(".dagger/test-services/" + f.source),
      { readOnly: true },
    );
  }
  for (const [name, pw] of Object.entries(s.secret_env ?? {}))
    base = base.withSecretVariable(
      name,
      dag.setSecret(id + "-" + pw, passwords.get(pw)!),
    );
  const command = [
    ...(await base.entrypoint()),
    ...(s.command ?? (await base.defaultArgs())),
  ];
  if (!command.length) throw Error();
  // Keep arbitrary metadata argv out of progress/exec descriptions. Shell
  // quoting here is purely a serialization of argv, never template expansion.
  const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'";
  const setup = "/run/rd-test-service-start",
    probe = "/run/rd-test-service-probe";
  const want = s.ready.stdout_equals;
  const health = [
    "exec >/dev/null 2>&1",
    "while :; do",
    "if out=$(" + s.ready.argv.map(quote).join(" ") + "); then",
    'out=${out#"${out%%[![:space:]]*}"}; out=${out%"${out##*[![:space:]]}"}',
    want === undefined
      ? "exit 0"
      : 'test "$out" = ' + quote(want) + " && exit 0",
    "fi; sleep 1; done",
  ].join("\n");
  return base
    .withMountedSecret(
      setup,
      dag.setSecret(
        id + "-cmd-" + s.port + "-" + randomUUID(),
        "exec >/dev/null 2>&1\nexec " + command.map(quote).join(" "),
      ),
      { mode: 0o444, owner: "0:0" },
    )
    .withMountedSecret(
      probe,
      dag.setSecret(id + "-probe-" + randomUUID(), health),
      { mode: 0o444, owner: "0:0" },
    )
    .withEnvVariable("RD_TEST_INVOCATION", id)
    .withDockerHealthcheck(
      ["timeout", "-k", "1", String(s.ready.timeout_seconds), "sh", probe],
      { retries: 1, interval: "1s" },
    )
    .withExposedPort(s.port)
    .asService({
      args: ["/bin/sh", setup],
      useEntrypoint: false,
      ...quiet,
    });
}

export async function executeGate(
  repo: Directory,
  clean: Container,
  step: RushCommandStep,
  gate: Gate,
) {
  const { profile, socket } = gate,
    id = randomUUID(),
    owned: OwnedLease[] = [];
  let stage = "prepare",
    failure: string | undefined;
  try {
    assertAlwaysRuns(
      await clean
        .file("/workspace/common/config/rush/command-line.json")
        .contents(),
    );
    if ((await clean.mounts()).length) throw Error();
    let test = clean
      .withEnvVariable("RD_TEST_INVOCATION", id)
      .withEnvVariable("RUSH_BUILD_CACHE_ENABLED", "0");
    const passwords = new Map(
      [
        ...(profile.bootstrap_passwords ?? []),
        ...(profile.generate_passwords ?? []),
      ].map((n) => [n, randomBytes(32).toString("base64url")]),
    );
    stage = "service-start";
    for (const [alias, s] of Object.entries(profile.services ?? {})) {
      stage = "service-prepare (" + alias + ")";
      const deadline = Date.now() + 1000 * s.ready.timeout_seconds;
      const service = await bounded(
        makeService(repo, s, profile, id, passwords),
        s.ready.timeout_seconds,
      );
      stage = "service-start (" + alias + ")";
      const started = service.start();
      owned.push({ started, stop: () => service.stop({ kill: true }) });
      await bounded(started, Math.max(0, deadline - Date.now()) / 1000);
      test = test.withServiceBinding(alias, service);
    }
    for (const [name, u] of Object.entries(profile.test_urls ?? {})) {
      const url =
        u.scheme +
        "://" +
        encodeURIComponent(u.user ?? "") +
        ":" +
        encodeURIComponent(passwords.get(u.password)!) +
        "@" +
        u.service +
        ":" +
        profile.services![u.service].port +
        "/" +
        encodeURIComponent(u.path);
      test = test.withSecretVariable(name, dag.setSecret(id + "-" + name, url));
    }
    if (profile.docker_engine) {
      stage = "engine-readiness";
      if (!socket) throw Error();
      const owner = (await clean.user()) || "0:0";
      test = test
        .withUnixSocket(socketPath, socket, { owner })
        .withEnvVariable("DOCKER_HOST", "unix://" + socketPath);
      await bounded(
        test
          .withExec(
            [
              "node",
              "--input-type=module",
              "-",
              socketPath,
              JSON.stringify(profile.docker_engine.preload),
            ],
            { ...quiet, stdin: imageProbe },
          )
          .sync(),
        30,
      );
    }
    stage = "rush-test";
    const catalog = parseRushProjects(
      await repo.file("rush.json").contents(),
    ).filter((p) => safeName(p.packageName));
    const run = await test
      .withNewFile(
        "/tmp/rd-catalog-" + id + ".json",
        JSON.stringify(catalog.map(({ packageName }) => ({ packageName }))),
      )
      .withExec(
        [
          step.command,
          "--input-type=commonjs",
          "-",
          "/tmp/rd-catalog-" + id + ".json",
          ...step.args,
        ],
        {
          ...quiet,
          expect: Exit.Any,
          stdin: testWrapper,
          redirectStderr: "/dev/null",
        },
      )
      .sync();
    if ((await run.exitCode()) !== 0)
      failure = await reportFailure(clean, run, catalog, id, gate.diagnostics);
  } catch {
    failure = stage;
  } finally {
    await finishGate(owned, failure);
  }
}
