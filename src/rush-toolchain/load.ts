import { ExistsType, type Directory } from "@dagger.io/dagger";

import type { RushToolchainDefinition } from "../model/rush-toolchain.ts";
import { readOptionalRushToolchain } from "./read.ts";

export async function loadOptionalRushToolchain(
  repo: Directory,
): Promise<RushToolchainDefinition | undefined> {
  return readOptionalRushToolchain({
    exists: (path, type) =>
      repo.exists(path, {
        expectedType:
          type === "file" ? ExistsType.RegularType : ExistsType.DirectoryType,
      }),
    isSymlink: (path) =>
      repo.exists(path, {
        expectedType: ExistsType.SymlinkType,
        doNotFollowSymlinks: true,
      }),
    readTextFile: (path) => repo.file(path).contents(),
  });
}
