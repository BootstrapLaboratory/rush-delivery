import fs from "node:fs";
import path from "node:path";
import { stringify, parse } from "yaml";
import { fixture, root, managed } from "./rush-entrypoint-fixture.mjs";

export const roots = [
  managed,
  "execution-plane",
  "tracker",
  "repository",
  "oci-lifecycle",
  "oci-attached",
  "coordinator",
  "fixture-a",
  "fixture-b",
  "fixture-c",
  "fixture-d",
];
const names = [...roots, "shared-lib", "unselected"];
export function createFixture(label) {
  const f = fixture(),
    read = (n) => fs.readFileSync(path.join(f.repo, n), "utf8"),
    json = (n) => JSON.parse(read(n));
  const write = (n, v) => f.write(n, JSON.stringify(v, null, 2) + "\n");
  const plan = (file, targets) =>
    write(file, {
      ...json("ci/oci-plan.json"),
      deploy_targets: targets,
      affected_projects_by_deploy_target: Object.fromEntries(
        targets.map((x) => [x, [x]]),
      ),
    });
  const dir = path.join(root, "test/fixtures/managed-test-acceptance");
  try {
    const rush = json("rush.json"),
      pkg = json("apps/" + managed + "/package.json");
    const deploy = read(".dagger/deploy/targets/" + managed + ".yaml"),
      pack = read(".dagger/package/targets/" + managed + ".yaml");
    rush.projects = names.map((name) => ({
      packageName: name,
      projectFolder: "apps/" + name,
    }));
    rush.eventHooks = {
      preRushInstall: ["node ci/probe.cjs pre-install root"],
      postRushInstall: [
        "node ci/probe.cjs post-install root",
        "uv venv --python 3.12.11 ci/.venv",
        "uv pip install --python ci/.venv/bin/python -r ci/requirements.txt",
      ],
    };
    write("rush.json", rush);
    const commands = json("common/config/rush/command-line.json");
    commands.commands.find((c) => c.name === "test").enableParallelism = true;
    write("common/config/rush/command-line.json", commands);
    const lock = read("common/config/rush/pnpm-lock.yaml");
    const tempLock = { ...parse(lock) };
    const source =
      tempLock.importers["."].dependencies["@rush-temp/" + managed];
    const deps = Object.fromEntries(
      names.map((n) => [
        "@rush-temp/" + n,
        Object.fromEntries(
          Object.entries(source).map(([k, v]) => [k, v.replaceAll(managed, n)]),
        ),
      ]),
    );
    tempLock.importers["."].dependencies = deps;
    tempLock.packages = {};
    tempLock.snapshots = {};
    for (const [name, d] of Object.entries(deps)) {
      const key = name + "@" + d.version;
      tempLock.packages[key] = {
        resolution: { tarball: d.version.slice(5) },
        version: "0.0.0",
      };
      tempLock.snapshots[key] = {};
    }
    // Synthetic, dependency-free external graph. Rush produces fresh tarball
    // integrity for its local temporary packages; tracked pins are still used.
    f.write("common/config/rush/pnpm-lock.yaml", stringify(tempLock));
    for (const name of names) {
      if (name !== managed)
        fs.cpSync(
          path.join(f.repo, "apps", managed),
          path.join(f.repo, "apps", name),
          { recursive: true },
        );
      const dependencies =
        name === "coordinator"
          ? Object.fromEntries(
              names
                .filter((n) => ![name, "unselected"].includes(n))
                .map((n) => [n, "1.0.0"]),
            )
          : name === managed
            ? { "shared-lib": "1.0.0" }
            : {};
      const scripts = {};
      for (const s of ["build", "lint", "test", "verify"])
        scripts[s] = "node ../../ci/probe.cjs " + s + " " + name;
      scripts.build += " && node scripts/build.mjs";
      scripts.test +=
        " && if test -f ../../ci/profile-required; then ../../ci/.venv/bin/python ../../ci/checks.py " +
        name +
        "; fi";
      write("apps/" + name + "/package.json", {
        ...pkg,
        name,
        dependencies,
        scripts,
      });
    }
    const inventory = [...roots, "unselected"];
    for (const name of inventory) {
      f.write(
        ".dagger/deploy/targets/" + name + ".yaml",
        deploy.replace("name: " + managed, "name: " + name),
      );
      f.write(
        ".dagger/package/targets/" + name + ".yaml",
        pack.replaceAll(managed, name),
      );
    }
    f.write(
      ".dagger/deploy/services-mesh.yaml",
      stringify({
        services: Object.fromEntries(
          inventory.map((n) => [n, { deploy_after: [] }]),
        ),
      }),
    );
    plan("ci/managed-plan.json", roots);
    plan("ci/partial-plan.json", ["oci-attached"]);
    plan("ci/legacy-plan.json", ["unselected"]);
    plan("ci/empty-plan.json", []);
    plan("ci/live-plan.json", [
      managed,
      "oci-lifecycle",
      "oci-attached",
      "coordinator",
    ]);
    f.write(
      ".dagger/toolchains/rush.yaml",
      fs
        .readFileSync(
          path.join(root, "test/fixtures/rush-toolchain.yaml"),
          "utf8",
        )
        .replace("rush-toolchain/v1", "rush-toolchain/v2") +
        "\nrun_as:\n  uid: 1001\n  gid: 1002\n",
    );
    fs.cpSync(
      path.join(root, "test/fixtures/managed-test-services"),
      path.join(f.repo, ".dagger/test-services"),
      { recursive: true },
    );
    const profilePath = ".dagger/test-services/rush.yaml",
      profile = parse(read(profilePath));
    profile.profiles["managed-integration"].when_any_managed_root = roots;
    f.write(profilePath, stringify(profile));
    const providersPath = ".dagger/application-images/providers.yaml";
    f.write(
      providersPath,
      read(providersPath)
        .replace("registry: ghcr.io", "registry_env: RD_OCI_REGISTRY")
        .replace(
          "repository_prefix: example/rush-delivery-tutorial",
          "repository_prefix_env: RD_OCI_PREFIX",
        ),
    );
    for (const n of ["requirements.txt", "probe.cjs", "checks.py"])
      f.write("ci/" + n, fs.readFileSync(path.join(dir, n)));
    f.write(
      "ci/managed_test_oci_probe.py",
      fs.readFileSync(
        path.join(root, "test/scripts/lib/managed-test-oci-probe.py"),
      ),
    );
    write("ci/identity.json", [1001, 1002]);
    f.write("ci/label", label + "\n");
    f.write("ci/profile-required", "");
    f.write("ci/fault", "none\n");
    const sha = f.commit();
    return { ...f, sha, read, writeJson: write, profilePath };
  } catch (e) {
    f.cleanup();
    throw e;
  }
}
