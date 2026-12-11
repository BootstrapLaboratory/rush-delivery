import type {
  RushExecutionPolicy,
  RushToolchainDefinition,
} from "../model/rush-toolchain.ts";
import { rushToolchainPath } from "./metadata-paths.ts";
import { parseRushToolchain } from "./parse.ts";

type RushToolchainRepository = {
  exists(path: string, type: "file" | "directory"): Promise<boolean>;
  isSymlink(path: string): Promise<boolean>;
  readTextFile(path: string): Promise<string>;
};

export async function readOptionalRushToolchain(
  repository: RushToolchainRepository,
): Promise<RushToolchainDefinition | undefined> {
  if (await repository.exists(rushToolchainPath, "file")) {
    return parseRushToolchain(await repository.readTextFile(rushToolchainPath));
  }
  if (
    (await repository.exists(rushToolchainPath, "directory")) ||
    (await repository.isSymlink(rushToolchainPath))
  ) {
    throw new Error("Rush toolchain metadata must resolve to a regular file.");
  }
  return undefined;
}

export function rushExecutionPolicy(
  definition: RushToolchainDefinition | undefined,
): RushExecutionPolicy {
  return definition?.version === "rush-delivery-rush-toolchain/v2"
    ? { kind: "non-root", identity: definition.run_as }
    : { kind: "legacy" };
}
