import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fixture, root, managed, worker } from "./rush-entrypoint-fixture.mjs";

export const dependency = "identity-lib";
export const stages = ["build", "lint", "test", "verify"];

// Dagger v0.21.12 interprets an outer refs/pull/... as a request to fetch
// that PR in its working directory. This fixture is a different Git repo.
export function consumerCliEnv(hostEnv) {
  const env = { ...hostEnv };
  delete env.GITHUB_REF;
  delete env.GITHUB_SHA;
  return env;
}

export function prepareConsumer(mode) {
  const f = fixture();
  const ids = {
    fresh: [1001, 1002],
    existing: [1000, 1000],
    v1: [0, 0],
    absent: [0, 0],
  }[mode];
  try {
    if (!ids) throw new Error("Unrecognized consumer fixture identity");
    f.cmd("node", [
      path.join(root, "test/scripts/build-oci-v081-matrix-fixture.mjs"),
      "mixed-package-only-opt-in",
      f.repo,
    ]);
    fs.cpSync(
      path.join(f.repo, "apps", managed),
      path.join(f.repo, "apps", dependency),
      { recursive: true },
    );
    const readJSON = (name) =>
      JSON.parse(fs.readFileSync(path.join(f.repo, name), "utf8"));
    const rush = readJSON("rush.json");
    rush.projects.push({
      packageName: dependency,
      projectFolder: "apps/" + dependency,
    });
    rush.eventHooks = {
      preRushInstall: ["node identity/probe.cjs pre-install"],
      postRushInstall: ["node identity/probe.cjs post-install"],
    };
    f.write("rush.json", JSON.stringify(rush));
    f.write("expected-ids.json", JSON.stringify(ids));
    f.write(
      "identity/probe.cjs",
      fs.readFileSync(path.join(root, "test/fixtures/rush-consumer-probe.cjs")),
    );
    f.write(
      "identity/temp.py",
      fs.readFileSync(path.join(root, "test/fixtures/rush-consumer-temp.py")),
    );
    const metadata = fs.readFileSync(
      path.join(root, "test/fixtures/rush-toolchain.yaml"),
      "utf8",
    );
    const usePython = mode !== "absent";
    if (mode === "absent")
      fs.unlinkSync(path.join(f.repo, ".dagger/toolchains/rush.yaml"));
    else
      f.write(
        ".dagger/toolchains/rush.yaml",
        ids[0] === 0
          ? metadata
          : metadata.replace("rush-toolchain/v1", "rush-toolchain/v2") +
              `\nrun_as:\n  uid: ${ids[0]}\n  gid: ${ids[1]}\n`,
      );
    for (const project of [managed, worker, dependency]) {
      const file = "apps/" + project + "/package.json";
      const pkg = readJSON(file);
      pkg.name = project;
      if (project !== dependency) pkg.dependencies = { [dependency]: "1.0.0" };
      for (const stage of stages) {
        pkg.scripts[stage] += " && node ../../identity/probe.cjs " + stage;
        if (stage === "test" && project !== managed && usePython) {
          pkg.scripts.test +=
            " && uv -q run --no-project --no-config --managed-python --python 3.12.11 -- python -I ../../identity/temp.py";
        }
      }
      f.write(file, JSON.stringify(pkg));
    }
    f.write(
      "common/config/rush/pnpm-lock.yaml",
      fs.readFileSync(
        path.join(root, "test/fixtures/rush-entrypoint-pnpm-lock.yaml"),
      ),
    );
    const sha = f.commit();
    return { ...f, sha, ids };
  } catch (error) {
    f.cleanup();
    throw error;
  }
}

// Include .git, file modes, and numeric ownership. Timestamps are not part of
// the assertion: reading a checkout can legitimately update its access times.
export function fingerprint(repo, { exceptRootLock = false } = {}) {
  const hash = createHash("sha256");
  function walk(dir) {
    for (const entry of fs.readdirSync(dir).sort()) {
      if (exceptRootLock && dir === repo && entry === "dagger.lock") continue;
      const file = path.join(dir, entry);
      const state = fs.lstatSync(file);
      const { uid, gid, mode } = state;
      hash.update(JSON.stringify([path.relative(repo, file), uid, gid, mode]));
      if (state.isDirectory()) walk(file);
      else if (state.isSymbolicLink()) hash.update(fs.readlinkSync(file));
      else
        hash.update(
          createHash("sha256").update(fs.readFileSync(file)).digest(),
        );
    }
  }
  walk(repo);
  return hash.digest("hex");
}
