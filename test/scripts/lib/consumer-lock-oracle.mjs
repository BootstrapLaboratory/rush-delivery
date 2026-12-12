// Test-only verifier for our synthetic beta.32 v2 fixture; not a public lock parser.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const name = "dagger.lock";
function refuse(stage) {
  throw new Error(
    `Consumer lock ${stage} refused: prepare the same selection locally, review dagger.lock and commit it before retrying.`,
  );
}

function regularBytes(dir, stage) {
  if (fs.realpathSync(dir) !== path.resolve(dir)) refuse(stage);
  const file = path.join(dir, name);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) refuse(stage);
  return fs.readFileSync(file);
}

export function lockRows(bytes) {
  try {
    const records = bytes
      .toString("utf8")
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => JSON.parse(line));
    if (
      JSON.stringify(records.shift()) !== '[["version","2"]]' ||
      records.some(
        (row) =>
          !Array.isArray(row) ||
          row.length !== 4 ||
          typeof row[0] !== "string" ||
          typeof row[1] !== "string" ||
          !Array.isArray(row[2]) ||
          typeof row[3] !== "string",
      )
    )
      refuse("format");
    return records;
  } catch {
    refuse("format");
  }
}

export function generatedLock(dir) {
  const bytes = regularBytes(dir, "initialization");
  if (
    !lockRows(bytes).some(
      (row) => row[1] === "oci-sha" && /^sha256:[0-9a-f]{64}$/.test(row[3]),
    )
  )
    refuse("initialization");
  return bytes;
}

export function committedLock(dir, sha) {
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
  try {
    if (!/^[0-9a-f]{40}$/.test(sha)) refuse("preparation");
    const tree = /^100644 blob ([0-9a-f]+)\tdagger\.lock\n$/.exec(
      git("ls-tree", sha, "--", name).toString(),
    );
    if (
      !tree ||
      git("ls-files", "--stage", "--", name).toString() !==
        `100644 ${tree[1]} 0\tdagger.lock\n`
    )
      refuse("preparation");
    const bytes = regularBytes(dir, "preparation");
    if (fs.statSync(path.join(dir, name)).mode & 0o111) refuse("preparation");
    if (!bytes.equals(git("cat-file", "blob", tree[1]))) refuse("preparation");
    lockRows(bytes);
    return bytes;
  } catch {
    refuse("preparation");
  }
}

export function verifyAfter(dir, expected) {
  if (!regularBytes(dir, "post-run").equals(expected)) refuse("post-run");
}

export function seedWorkspace(dir, bytes) {
  // The caller supplies a freshly created private Git workspace. Never overwrite.
  if (fs.realpathSync(dir) !== path.resolve(dir)) refuse("workspace seed");
  try {
    fs.writeFileSync(path.join(dir, name), bytes, { flag: "wx", mode: 0o600 });
  } catch {
    refuse("workspace seed");
  }
}
