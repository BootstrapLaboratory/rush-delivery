// Copied into the synthetic consumer only. Never print connection values.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const names = [
  "CONTROL_PLANE_TEST_DATABASE_URL",
  "DATABASE_URL",
  "GITLAB_TRACKER_ADAPTER_DATABASE_URL",
  "GITLAB_REPOSITORY_ADAPTER_DATABASE_URL",
];
const stage = process.argv[2];
const project = path.basename(process.cwd());
const marks = [
  ".test-write",
  path.join(process.env.HOME, ".test-write"),
  "/tmp/.test-write",
  "/fixture-cache/.test-write",
];
assert.deepEqual([process.getuid(), process.getgid()], [1001, 1002]);
if (stage === "verify") {
  for (const n of [...names, "FIXTURE_REDIS", "POSTGRES_PASSWORD"])
    assert.equal(process.env[n], undefined);
  for (const f of marks) assert.equal(fs.existsSync(f), false);
} else if (stage === "fail") {
  if (project !== "identity-lib") {
    console.log("OUT_FIXTURE_" + project);
    console.error("ERR_FIXTURE_" + project);
    process.exit(23);
  }
} else if (project === "control-plane-api") {
  assert.equal(process.env.PUBLIC_LABEL, undefined);
  assert.equal(process.env.POSTGRES_PASSWORD, undefined);
  function run(bin, args, env, ok = true) {
    const r = spawnSync(bin, args, {
      env: { PATH: process.env.PATH, ...env },
      encoding: "utf8",
      timeout: 8000,
    });
    assert.ok(!r.error && r.signal === null && Number.isInteger(r.status));
    assert.equal(r.status === 0, ok, bin + " unexpected result");
    return r;
  }
  const urls = names.map((k) => new URL(process.env[k]));
  for (const [i, u] of urls.entries()) {
    const env = {
      PGHOST: u.hostname,
      PGUSER: u.username,
      PGPASSWORD: u.password,
      PGDATABASE: u.pathname.slice(1),
      PGCONNECT_TIMEOUT: "3",
    };
    const query = (sql, extra = {}, ok = true) =>
      run(
        "psql",
        ["-XqAtw", "-v", "ON_ERROR_STOP=1", "-c", sql],
        { ...env, ...extra },
        ok,
      );
    assert.equal(
      query("select current_database() || ':' || current_user").stdout.trim(),
      env.PGDATABASE + ":" + env.PGUSER,
    );
    assert.equal(
      query(
        "select rolsuper, rolcreatedb from pg_roles where rolname=current_user",
      ).stdout.trim(),
      i === 1 ? "f|t" : "f|f",
    );
    assert.equal(
      query(
        "create table receipt(n int); insert into receipt values (42); select n from receipt",
      ).stdout.trim(),
      "42",
    );
    const refused = query(
      "select 1",
      { PGDATABASE: urls[(i + 1) % 4].pathname.slice(1) },
      false,
    );
    assert.match(refused.stderr, /permission denied for database/);
    if (i === 1) {
      query("create database fixture_transient");
      query("drop database fixture_transient");
    }
  }
  const redis = new URL(process.env.FIXTURE_REDIS);
  const redisCmd = (db, ...cmd) =>
    run("redis-cli", ["--raw", "-e", "-h", redis.hostname, "-n", db, ...cmd], {
      REDISCLI_AUTH: redis.password,
    }).stdout.trim();
  assert.equal(redis.pathname, "/15");
  assert.equal(redisCmd("15", "SET", "receipt", "42"), "OK");
  assert.equal(redisCmd("15", "GET", "receipt"), "42");
  assert.equal(redisCmd("0", "EXISTS", "receipt"), "0");
  for (const f of marks) fs.writeFileSync(f, "private-fixture");
}
