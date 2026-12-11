import type { Container, Directory } from "@dagger.io/dagger";

import {
  publishResolvedRushInstallCache,
  installResolvedRushCache,
  resolveRushInstallCache,
} from "../rush-cache/resolve.ts";
import { buildRushCacheSpec } from "../rush-cache/spec.ts";
import { prepareRushContainer } from "./container.ts";
import { loadOptionalRushToolchain } from "../rush-toolchain/load.ts";
import type { RushProviderOptions } from "./provider-options.ts";

export type RushWorkflowContainerOptions = RushProviderOptions & {
  hostEnv?: Record<string, string>;
};

export async function prepareRushWorkflowContainer(
  repo: Directory,
  options: RushWorkflowContainerOptions,
): Promise<Container> {
  return prepareRushContainer(repo, {
    hostEnv: options.hostEnv,
    policy: options.toolchainImagePolicy,
    provider: options.toolchainImageProvider,
    providers: options.toolchainImageProviders,
  });
}

export async function installRushWithCache(
  repo: Directory,
  container: Container,
  options: RushWorkflowContainerOptions,
): Promise<Container> {
  const toolchain =
    options.rushCacheProvider === "off"
      ? undefined
      : await loadOptionalRushToolchain(repo);
  const cacheSpec = buildRushCacheSpec({
    config: options.rushCacheProviders.cache,
    identity:
      toolchain?.version === "rush-delivery-rush-toolchain/v2"
        ? toolchain.run_as
        : undefined,
  });
  const resolvedCache = await resolveRushInstallCache(container, cacheSpec, {
    hostEnv: options.hostEnv,
    policy: options.rushCachePolicy,
    provider: options.rushCacheProvider,
    providers: options.rushCacheProviders,
  });
  const rushContainer = installResolvedRushCache(resolvedCache);

  await publishResolvedRushInstallCache(rushContainer, resolvedCache);

  return rushContainer;
}
