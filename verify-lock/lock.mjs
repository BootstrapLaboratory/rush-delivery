import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export const runtime = "v1.0.0-beta.32";
export const engine = runtime + "+1a5c6d85";
export const shaPattern = /^[0-9a-f]{40}$/;
const limit = 8 * 1024 * 1024;
export class Refusal extends Error {}
export function requireThat(ok, stage) {
  if (!ok) throw new Refusal(stage);
}
export function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}
export function validate(bytes) {
  try {
    requireThat(bytes.length <= limit, "format");
    const rows = new TextDecoder("utf-8", { fatal: true })
      .decode(bytes)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((s) => JSON.parse(s));
    requireThat(JSON.stringify(rows.shift()) === '[["version","2"]]', "format");
    for (const row of rows) {
      requireThat(
        Array.isArray(row) &&
          row.length === 4 &&
          typeof row[0] === "string" &&
          typeof row[1] === "string" &&
          row[1] &&
          Array.isArray(row[2]) &&
          typeof row[3] === "string" &&
          row[3],
        "format",
      );
      const ordered = (v) =>
        Array.isArray(v)
          ? v.every(ordered)
          : v === null || typeof v !== "object";
      requireThat(ordered(row[2]), "unordered lock input");
      const options = new Set();
      for (const v of row[2].toReversed()) {
        if (
          !Array.isArray(v) ||
          v.length !== 2 ||
          typeof v[0] !== "string" ||
          !v[0]
        )
          break;
        requireThat(!options.has(v[0]), "duplicate lock option");
        options.add(v[0]);
      }
    }
    return bytes;
  } catch {
    throw new Refusal("invalid beta.32 dagger.lock");
  }
}
export function readLock(dir, optional = false) {
  try {
    requireThat(fs.realpathSync(dir) === path.resolve(dir), "unsafe directory");
    const name = path.join(dir, "dagger.lock");
    if (optional && !fs.lstatSync(name, { throwIfNoEntry: false })) return null;
    const fd = fs.openSync(
      name,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    try {
      const st = fs.fstatSync(fd);
      requireThat(
        st.isFile() && !(st.mode & 0o111) && st.size <= limit,
        "unsafe lock",
      );
      return validate(fs.readFileSync(fd));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    throw new Refusal("missing, unsafe or invalid dagger.lock");
  }
}
export function git(cwd, args, extra = {}) {
  return execFileSync(
    "git",
    ["--no-replace-objects", "-c", "core.hooksPath=/dev/null", ...args],
    {
      cwd,
      maxBuffer: limit,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_TERMINAL_PROMPT: "0",
        GIT_ALLOW_PROTOCOL: "https:file",
        ...extra,
      },
    },
  );
}
export function blob(repo, sha, optional = false) {
  const entry = git(repo, ["ls-tree", sha, "--", "dagger.lock"]).toString();
  if (!entry && optional) return null;
  const tree = /^100644 blob ([0-9a-f]{40})\tdagger\.lock\n$/.exec(entry);
  requireThat(tree, "selected commit has no regular root dagger.lock");
  return {
    oid: tree[1],
    bytes: validate(git(repo, ["cat-file", "blob", tree[1]])),
  };
}
export function checkout(repo, sha, init) {
  requireThat(
    git(repo, ["rev-parse", "--show-toplevel"]).toString().trim() === repo &&
      git(repo, ["rev-parse", "HEAD"]).toString().trim() === sha,
    "checkout is not the selected commit root",
  );
  const bytes = readLock(repo, init);
  if (init) {
    // Never let an ignored or staged deletion become the proposed replacement.
    const tree = git(repo, ["ls-tree", sha, "--", "dagger.lock"]).toString();
    const index = git(repo, [
      "ls-files",
      "--stage",
      "--",
      "dagger.lock",
    ]).toString();
    requireThat(
      index === tree.replace(/^100644 blob ([0-9a-f]{40})\t/, "100644 $1 0\t"),
      "staged or unsafe lock; review the index before initializing",
    );
    if (!tree) {
      try {
        git(repo, ["check-ignore", "--quiet", "--", "dagger.lock"]);
        throw new Refusal("ignored dagger.lock");
      } catch (error) {
        if (error.status !== 1) throw error;
      }
    }
    if (!bytes)
      requireThat(
        !git(repo, ["ls-tree", sha, "--", "dagger.lock"]).length,
        "tracked lock missing",
      );
    return bytes;
  }
  const expected = blob(repo, sha);
  requireThat(
    git(repo, ["ls-files", "--stage", "--", "dagger.lock"]).toString() ===
      `100644 ${expected.oid} 0\tdagger.lock\n` && bytes.equals(expected.bytes),
    "index or working lock differs from selected commit",
  );
  return bytes;
}
export function scope({ sha, target, module, repository, kind = "managed" }) {
  requireThat(
    ["managed", "package-only"].includes(kind),
    "unknown preparation kind",
  );
  requireThat(
    shaPattern.test(sha) &&
      /^[a-zA-Z0-9@][a-zA-Z0-9@._/-]{0,239}$/.test(target),
    "invalid SHA or target",
  );
  return {
    version: 1,
    sha,
    target,
    module,
    repository,
    kind,
    runtime,
    engine,
    event: "workflow_call",
    environment: "prod",
    artifactPrefix: "deploy-target",
    deployTagPrefix: "deploy/prod",
  };
}
export function tagSnapshot(repo) {
  // Hash Git's sorted bytes, not a decoded string. Annotated tag objects
  // identify their peeled targets too. Never print customer ref names.
  return digest(
    git(repo, [
      "for-each-ref",
      "--sort=refname",
      "--format=%(objectname) %(refname)",
      "refs/tags/",
    ]),
  );
}
export function receipt(selection, bytes, tags) {
  requireThat(/^[a-f0-9]{64}$/.test(tags), "missing tag snapshot");
  return digest(JSON.stringify(["v2", selection, digest(bytes), tags]));
}
