import type { RushExecutionIdentity } from "./rush-toolchain.ts";

export type RushCacheProvider = "off" | "github";

export type RushCachePolicy = "lazy" | "pull-or-build";

export type RushCacheConfig = {
  paths: string[];
  version: string;
};

export type RushCacheSpec = RushCacheConfig & {
  identity?: RushExecutionIdentity;
};

export type NormalizedRushCacheSpec = RushCacheSpec;

export type RushCacheReference = {
  imagePath: string;
  reference: string;
  registry: string;
  repository: string;
  tag: string;
};

export type RushCacheResolution = {
  cacheHit: boolean;
  paths: string[];
  provider: RushCacheProvider;
  reference?: RushCacheReference;
  spec: RushCacheSpec;
};

export type GithubRushCacheProviderDefinition = {
  image_namespace: string;
  kind: "github_container_registry";
  registry: string;
  repository_env: string;
  token_env: string;
  username_env: string;
};

export type RushCacheProvidersDefinition = {
  cache: RushCacheConfig;
  providers: {
    github?: GithubRushCacheProviderDefinition;
  };
};
