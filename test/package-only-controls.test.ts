import assert from "node:assert/strict";
import { test } from "node:test";
import type { Directory } from "@dagger.io/dagger";
import { assertPackageOnlyControlsUnchanged } from "../src/stages/package-stage/package-only-controls.ts";

const mesh = ".dagger/deploy/services-mesh.yaml";
const managed = ".dagger/deploy/targets/api.yaml";
const customer = ".dagger/package/targets/customer.yaml";
const provider = ".dagger/application-images/providers.yaml";
const ignore = "policy/grype.yaml";
const original = {
  [mesh]: "api only",
  [managed]: "deploy api",
  [customer]: "package customer",
  [provider]: "customer registry",
  [ignore]: "reviewed",
};
function snapshot(
  files: Record<string, string>,
  symlinks: string[] = [],
): Directory {
  const paths = Object.keys(files);
  return {
    async exists(path: string, opts?: { expectedType?: string }) {
      return opts?.expectedType === "SYMLINK_TYPE"
        ? symlinks.includes(path)
        : paths.includes(path) || paths.some((p) => p.startsWith(path + "/"));
    },
    directory(path: string) {
      return {
        async entries() {
          return paths
            .filter((p) => p.startsWith(path + "/"))
            .map((p) => p.slice(path.length + 1));
        },
      };
    },
    file(path: string) {
      return {
        async digest() {
          if (!Object.hasOwn(files, path)) throw new Error("Missing file");
          return files[path];
        },
      };
    },
  } as unknown as Directory;
}

test("package-only handoff protects roles, registry and selected scan controls, not unrelated project output", async () => {
  const check = (changed: Directory) =>
    assertPackageOnlyControlsUnchanged(
      snapshot(original),
      changed,
      [ignore],
      true,
    );
  // Provider-off does not inspect even an unusable, unrelated provider path.
  await assertPackageOnlyControlsUnchanged(
    snapshot(original),
    snapshot(original, [provider]),
    [ignore],
    false,
  );
  await check(
    snapshot({
      ...original,
      ".dagger/package/targets/compiled.txt": "from Build",
      "apps/customer/dist/app": "new output",
    }),
  );
  for (const path of [
    mesh,
    customer,
    managed,
    provider,
    ignore,
    ".dagger/deploy/targets/customer.yaml",
    ".dagger/package/targets/new.yaml",
  ]) {
    await assert.rejects(
      () => check(snapshot({ ...original, [path]: "changed" })),
      /changed package-only OCI delivery metadata or scan policy/,
    );
  }
  const deleted: Record<string, string> = { ...original };
  delete deleted[managed];
  await assert.rejects(
    () => check(snapshot(deleted)),
    /changed package-only OCI delivery metadata/,
  );
  for (const alias of [
    ".dagger/package",
    ".dagger/deploy/targets",
    customer,
    "policy",
    ignore,
  ]) {
    await assert.rejects(
      () => check(snapshot(original, [alias])),
      /must not be symbolic links/,
    );
  }
});
