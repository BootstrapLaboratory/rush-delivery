import type { Container, Directory } from "@dagger.io/dagger";
import { loadOptionalRushToolchain } from "./load.ts";

// Only consult authoritative source metadata, not a projected marker variable.
export async function assertRushHomeProjection(
  repo: Directory,
  container: Container,
  env: Record<string, string>,
): Promise<void> {
  if (!Object.hasOwn(env, "HOME")) return;
  const definition = await loadOptionalRushToolchain(repo);
  if (
    definition?.version === "rush-delivery-rush-toolchain/v2" &&
    env.HOME !== (await container.envVariable("HOME"))
  ) {
    throw new Error("Rush run_as: conflicting HOME projection.");
  }
}
