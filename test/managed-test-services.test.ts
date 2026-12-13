import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse, stringify } from "yaml";
import {
  assertTestProjectionBoundary,
  parseProfiles,
  readProfiles,
  selectProfile,
} from "../src/test-services/profile.ts";
import {
  assertAlwaysRuns,
  finishGate,
} from "../src/test-services/lifecycle.ts";
const text = fs.readFileSync(
  new URL("./fixtures/managed-test-services/rush.yaml", import.meta.url),
  "utf8",
);
const roots = ["control-plane", "execution-plane"];
test("active profiles reserve the endpoint, run ID and application URL names from caller projections", () => {
  const profile = parseProfiles(text, roots)["managed-integration"];
  for (const variant of [profile, { ...profile, docker_engine: undefined }]) {
    for (const key of ["DOCKER_HOST", "RD_TEST_INVOCATION", "DATABASE_URL"])
      assert.throws(
        () => assertTestProjectionBoundary(variant, new Set([key])),
        {
          message:
            "Managed test input conflicts with a selected environment projection.",
        },
      );
    assert.doesNotThrow(() =>
      assertTestProjectionBoundary(variant, new Set(["BUILD_PUBLIC"])),
    );
  }
});
test("unconfirmed cleanup blocks handoff and never replaces the primary refusal", async () => {
  let stops = 0;
  const lease = {
    started: Promise.resolve(),
    stop: async () => {
      stops++;
      throw Error("private");
    },
  };
  await assert.rejects(finishGate([lease]), {
    message: "Managed test gate failed: service-cleanup.",
  });
  await assert.rejects(finishGate([lease], "rush-test"), {
    message: "Managed test gate failed: rush-test; service-cleanup.",
  });
  let start!: () => void;
  const started = new Promise<void>((ok) => {
    start = ok;
  });
  await assert.rejects(
    finishGate(
      [
        {
          started,
          stop: async () => {
            stops++;
          },
        },
      ],
      "service-start",
      0.01,
    ),
    /service-start; service-cleanup/,
  );
  assert.equal(stops, 2);
  start();
  await new Promise((ok) => setImmediate(ok));
  assert.equal(stops, 3);
});
test("live tests require one non-incremental bulk command, including in Rush JSONC", () => {
  assert.doesNotThrow(() =>
    assertAlwaysRuns(
      '{/* Rush config */"commands":[{"name":"test","commandKind":"bulk",}],}',
    ),
  );
  for (const cmd of [
    { commandKind: "phased" },
    { commandKind: "bulk", incremental: true },
    { commandKind: "bulk", watchForChanges: true },
  ]) {
    assert.throws(
      () =>
        assertAlwaysRuns(
          JSON.stringify({ commands: [{ name: "test", ...cmd }] }),
        ),
      /non-incremental/,
    );
  }
  for (const text of ['{"extends":"unqualified"}', "{}", "{"])
    assert.throws(() => assertAlwaysRuns(text), /non-incremental/);
});
test("complete profile, closed schema and opt-in selection", () => {
  assert.equal(
    fs.readFileSync("schemas/rush-test-services.schema.json", "utf8"),
    fs.readFileSync("src/test-services/rush-test-services.schema.json", "utf8"),
  );
  const profiles = parseProfiles(text, roots);
  for (const s of [[], ["dependency"]])
    assert.equal(selectProfile(profiles, s, false, true), undefined);
  assert.throws(
    () => selectProfile(profiles, roots, false, true),
    /not-authorized/,
  );
  assert.throws(
    () => selectProfile(profiles, roots, true, false),
    /No test engine socket/,
  );
  assert.equal(
    selectProfile(profiles, roots, true, true),
    profiles["managed-integration"],
  );
  assert.throws(
    () =>
      selectProfile(
        { ...profiles, second: profiles["managed-integration"] },
        roots,
        true,
        true,
      ),
    /ambiguous/,
  );
});
test("reject malformed profiles without leaking raw metadata", () => {
  const cases: ((p: any) => void)[] = [
    (p) => (p.test_public_build_env = ["SECRET"]),
    (p) => (p.platform = "any"),
    (p) => (p.when_any_managed_root = []),
    (p) => p.when_any_managed_root.push(roots[0]),
    (p) => (p.when_any_managed_root = ["missing"]),
    (p) => (p.services.pg.port = 0),
    (p) => (p.services.pg.port = 65536),
    (p) => (p.services.pg.ready.timeout_seconds = 121),
    (p) => (p.services.pg.ready.argv = ["probe\0suffix"]),
    (p) => (p.services.pg.ready.argv = []),
    (p) => (p.services.pg.image = "pg:latest"),
    (p) => (p.services.pg.depends_on = ["pg"]),
    (p) => (p.services["test-engine"] = p.services.cache),
    (p) => p.generate_passwords.push("pg-admin"),
    (p) => p.generate_passwords.push("unused"),
    (p) => (p.services.cache.secret_env.EXTRA = "control"),
    (p) => (p.test_urls.DATABASE_URL.password = "pg-admin"),
    (p) => (p.test_urls.DATABASE_URL.service = "cache"),
    (p) => (p.services.pg.files[0].source = "../escape"),
    (p) => (p.services.pg.files[0].mount = "/etc/config"),
    (p) => p.services.pg.files.push(p.services.pg.files[0]),
    (p) => (p.test_urls.DATABASE_URL.path = "x?secret"),
    (p) => (p.test_urls.HOME = p.test_urls.DATABASE_URL),
    (p) => (p.test_urls.PYTHONPATH = p.test_urls.DATABASE_URL),
    (p) => (p.services.cache.secret_env.LD_PRELOAD = "redis-app"),
    (p) => p.docker_engine.preload.push(p.docker_engine.preload[0]),
    ...["library/alpine:3.16.3", "docker.io/library/alpine:3.16.3"].map(
      (tag) => (p: any) =>
        p.docker_engine.preload.push({ ...p.docker_engine.preload[0], tag }),
    ),
    (p) => (p.docker_engine.preload[0].source = "alpine:latest"),
    (p) => (p.docker_engine.preload[0].tag = "redis:7"),
    (p) => {
      delete p.services;
      delete p.docker_engine;
    },
  ];
  for (const change of cases) {
    const doc = parse(text);
    change(doc.profiles["managed-integration"]);
    assert.throws(
      () => parseProfiles(stringify(doc), roots),
      /^Error: \.dagger\/test-services\/rush.yaml: [a-z-]+$/,
    );
  }
  for (const raw of [
    text + "profiles: {}",
    text.replace("pg-admin]", "&secret [private-sentinel]"),
    "password: [private-sentinel",
    text.replace("managed-integration:", "!!str private-sentinel:"),
  ]) {
    assert.throws(
      () => parseProfiles(raw, roots),
      (e) => e instanceof Error && !e.message.includes("private-sentinel"),
    );
  }
});
test("discovery is fail-closed at every existing path component", async () => {
  const parts = [
    ".dagger",
    ".dagger/test-services",
    ".dagger/test-services/rush.yaml",
  ];
  const repo = {
    entries: async (p: string) =>
      ({
        ".": [".dagger"],
        ".dagger": ["test-services"],
        ".dagger/test-services": [
          "rush.yaml",
          "init-pg.sh",
          "probe-cache.sh",
          "start-cache.sh",
        ],
      })[p] ?? [],
    exists: async () => true,
    isSymlink: async () => false,
    readTextFile: async () => text,
  };
  assert(await readProfiles(repo, roots));
  assert.equal(
    await readProfiles({ ...repo, entries: async () => [] }, roots),
    undefined,
  );
  for (const bad of [...parts, ".dagger/test-services/start-cache.sh"]) {
    await assert.rejects(
      readProfiles({ ...repo, isSymlink: async (p) => p === bad }, roots),
      /unreadable-profile|invalid-setup-file/,
    );
    await assert.rejects(
      readProfiles({ ...repo, exists: async (p) => p !== bad }, roots),
      /unreadable-profile|invalid-setup-file/,
    );
  }
  await assert.rejects(
    readProfiles(
      {
        ...repo,
        entries: async () => {
          throw Error("SECRET");
        },
      },
      roots,
    ),
    /unreadable-profile$/,
  );
});
