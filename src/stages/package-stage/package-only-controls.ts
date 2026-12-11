import type { Directory, ExistsType } from "@dagger.io/dagger";
import { applicationImageProvidersPath } from "../../application-images/metadata-paths.ts";
import {
  servicesMeshPath,
  deployTargetsDirectory,
} from "../deploy/metadata-paths.ts";
import { packageTargetsDirectory } from "./metadata-paths.ts";

// Compare the actual handoff after runtime canonicalization, before preparing
// or publishing images. Build owns compiled output, not delivery declarations
// or the contents of the selected scanner policy files.
async function controlSnapshot(
  repo: Directory,
  ignoreFiles: string[],
  namedProvider: boolean,
) {
  const checked = new Map<string, Promise<void>>();
  function rejectAliases(path: string): Promise<void> {
    let check = checked.get(path);
    if (!check) {
      check = (async () => {
        const parent = path.lastIndexOf("/");
        if (parent >= 0) await rejectAliases(path.slice(0, parent));
        if (
          await repo.exists(path, {
            doNotFollowSymlinks: true,
            expectedType: "SYMLINK_TYPE" as ExistsType,
          })
        ) {
          throw new Error(
            "Package-only OCI delivery control paths must not be symbolic links.",
          );
        }
      })();
      checked.set(path, check);
    }
    return check;
  }
  const targetFiles = await Promise.all(
    [packageTargetsDirectory, deployTargetsDirectory].map(async (dir) => {
      await rejectAliases(dir);
      if (!(await repo.exists(dir))) return [];
      return (await repo.directory(dir).entries())
        .filter((name) => name.endsWith(".yaml"))
        .map((name) => `${dir}/${name}`);
    }),
  );
  const files = new Set([
    servicesMeshPath,
    ...targetFiles.flat(),
    ...ignoreFiles,
  ]);
  if (namedProvider) files.add(applicationImageProvidersPath);
  return Promise.all(
    [...files].sort().map(async (path) => {
      await rejectAliases(path);
      return [path, await repo.file(path).digest({ excludeMetadata: true })];
    }),
  );
}

export async function assertPackageOnlyControlsUnchanged(
  source: Directory,
  packaged: Directory,
  ignoreFiles: string[],
  namedProvider: boolean,
): Promise<void> {
  const [before, after] = await Promise.all(
    [source, packaged].map((repo) =>
      controlSnapshot(repo, ignoreFiles, namedProvider),
    ),
  );
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Error(
      "Rush Build changed package-only OCI delivery metadata or scan policy; refusing to package.",
    );
  }
}
