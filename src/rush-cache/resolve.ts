import { dag, type Container, type Secret } from "@dagger.io/dagger";
import { installRush } from "../rush/container.ts";

import type {
  RushCacheProvider,
  RushCachePolicy,
  RushCacheProvidersDefinition,
  RushCacheResolution,
  RushCacheSpec,
} from "../model/rush-cache.ts";
import {
  buildRushCacheArchiveCommand,
  buildRushCacheRestoreCommand,
  buildGithubRushCacheResolvePlan,
  isMissingRushCacheImageError,
  RUSH_CACHE_ARCHIVE_IMAGE_PATH,
  RUSH_CACHE_ARCHIVE_INPUT,
  RUSH_CACHE_ARCHIVE_OUTPUT,
  RUSH_CACHE_OUTPUT_DIR,
  shouldPublishRushCache,
} from "./resolve-plan.ts";

export type ResolveRushInstallCacheOptions = {
  hostEnv?: Record<string, string>;
  policy?: RushCachePolicy;
  provider?: RushCacheProvider;
  providers: RushCacheProvidersDefinition;
};

type RegistryAuth = {
  address: string;
  secret: Secret;
  username: string;
};

export type ResolvedRushInstallCache = RushCacheResolution & {
  container: Container;
  publish: boolean;
  registryAuth?: RegistryAuth;
};

export function installResolvedRushCache(
  resolution: ResolvedRushInstallCache,
): Container {
  if (!resolution.cacheHit) return installRush(resolution.container);
  // Rush may rename an entire restored node_modules into its recycler. On an
  // overlay filesystem a directory in a lower layer cannot always be renamed
  // (EXDEV). Extract and run the real installer in ONE filesystem transaction.
  return installRush(
    resolution.container,
    buildRushCacheRestoreCommand(resolution.paths),
  ).withoutMount(RUSH_CACHE_ARCHIVE_INPUT);
}

export async function resolveRushInstallCache(
  container: Container,
  spec: RushCacheSpec,
  options: ResolveRushInstallCacheOptions,
): Promise<ResolvedRushInstallCache> {
  const provider = options.provider ?? "off";

  switch (provider) {
    case "off":
      return {
        cacheHit: false,
        container,
        paths: spec.paths,
        publish: false,
        provider,
        spec,
      };
    case "github":
      return resolveGithubRushInstallCache(container, spec, options);
  }
}

async function resolveGithubRushInstallCache(
  container: Container,
  spec: RushCacheSpec,
  options: ResolveRushInstallCacheOptions,
): Promise<ResolvedRushInstallCache> {
  const plan = buildGithubRushCacheResolvePlan(
    spec,
    options.providers,
    options.hostEnv ?? {},
  );
  const secret = dag.setSecret(
    plan.registryAuth.tokenSecretName,
    plan.registryAuth.token,
  );
  const registryAuth = {
    address: plan.registryAuth.address,
    secret,
    username: plan.registryAuth.username,
  };
  const authenticatedContainer = dag
    .container()
    .withRegistryAuth(registryAuth.address, registryAuth.username, secret);

  try {
    const cacheContainer = authenticatedContainer.from(
      plan.reference.reference,
      // This is a writable install cache. A new job must see the latest
      // archive published to the same tag, not a previous workspace pin.
      { noLock: true },
    );

    await cacheContainer.sync();
    console.error(`[rush-cache] using ${plan.reference.reference}`);

    return {
      cacheHit: true,
      container: container.withMountedFile(
        RUSH_CACHE_ARCHIVE_INPUT,
        cacheContainer.file(RUSH_CACHE_ARCHIVE_IMAGE_PATH),
      ),
      paths: spec.paths,
      publish: shouldPublishRushCache(options.policy),
      provider: "github",
      reference: plan.reference,
      registryAuth,
      spec,
    };
  } catch (error) {
    if (!isMissingRushCacheImageError(error, plan.reference)) {
      throw error;
    }

    console.error(`[rush-cache] building ${plan.reference.reference}`);

    return {
      cacheHit: false,
      container,
      paths: spec.paths,
      publish: shouldPublishRushCache(options.policy),
      provider: "github",
      reference: plan.reference,
      registryAuth,
      spec,
    };
  }
}

export async function publishResolvedRushInstallCache(
  installedContainer: Container,
  resolution: ResolvedRushInstallCache,
): Promise<string | undefined> {
  if (
    resolution.provider !== "github" ||
    !resolution.publish ||
    resolution.reference === undefined ||
    resolution.registryAuth === undefined
  ) {
    return undefined;
  }

  const identity = resolution.spec.identity;
  const archiveFile = installedContainer
    .withMountedDirectory(
      RUSH_CACHE_OUTPUT_DIR,
      dag.directory(),
      identity ? { owner: `${identity.uid}:${identity.gid}` } : {},
    )
    .withExec(["bash", "-lc", buildRushCacheArchiveCommand(resolution.paths)], {
      expand: false,
    })
    .file(RUSH_CACHE_ARCHIVE_OUTPUT);
  const cacheImage = dag
    .container()
    .withRegistryAuth(
      resolution.registryAuth.address,
      resolution.registryAuth.username,
      resolution.registryAuth.secret,
    )
    .withLabel(
      "org.opencontainers.image.source",
      `https://github.com/${resolution.reference.repository}`,
    )
    .withFile(RUSH_CACHE_ARCHIVE_IMAGE_PATH, archiveFile, {
      permissions: 0o644,
    });

  const publishedReference = await cacheImage.publish(
    resolution.reference.reference,
  );

  console.error(`[rush-cache] published ${publishedReference}`);

  return publishedReference;
}
