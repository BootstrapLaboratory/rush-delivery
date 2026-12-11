import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const managed = "control-plane-api";
export const worker = "matrix-worker";
export function fixture() {
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "rd-rush-entrypoints-"),
  );
  const repo = path.join(scratch, "consumer");
  function write(name, contents) {
    const file = path.join(repo, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
  function cmd(command, args) {
    return execFileSync(command, args, {
      cwd: repo,
      encoding: "utf8",
      timeout: 600000,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 8 * 1024 * 1024,
    });
  }
  function call(name, args, exportTo) {
    console.log("Checking", name, exportTo ?? "");
    try {
      return cmd("dagger", [
        "--silent",
        "-m",
        root,
        "call",
        name,
        "--repo=" + repo,
        ...args,
        ...(exportTo
          ? ["export", "--path=" + path.join(scratch, exportTo)]
          : []),
      ]);
    } catch (error) {
      // These CLI fixtures run with credential providers off, never host secrets.
      throw new Error(name + ": " + error.stderr?.toString().slice(-6000));
    }
  }
  function git(...args) {
    return cmd("git", args).trim();
  }
  function npmRelease() {
    write(
      ".dagger/release/npm.yaml",
      fs
        .readFileSync(
          path.join(root, "test/fixtures/rush-repo/.dagger/release/npm.yaml"),
          "utf8",
        )
        .replace("https://registry.npmjs.org/", "https://npm.invalid/"),
    );
    write(
      "common/config/rush/.npmrc-publish",
      "//npm.invalid/:_authToken=${NPM_TOKEN}\n",
    );
  }
  function commit() {
    git("add", ".");
    git(
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-qm",
      "fixture",
    );
    return git("rev-parse", "HEAD");
  }
  const cleanup = () => fs.rmSync(scratch, { recursive: true, force: true });
  try {
    fs.cpSync(
      path.join(root, "examples/oci-application-image-rush-repo"),
      repo,
      {
        recursive: true,
        filter: (p) =>
          !["node_modules", "dist", "temp", ".git"].includes(path.basename(p)),
      },
    );
    write(
      ".dagger/toolchains/rush.yaml",
      fs.readFileSync(
        path.join(root, "test/fixtures/rush-toolchain-run-as.yaml"),
      ),
    );
    git("init", "-qb", "main");
    return {
      scratch,
      repo,
      write,
      cmd,
      call,
      git,
      commit,
      cleanup,
      npmRelease,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}
