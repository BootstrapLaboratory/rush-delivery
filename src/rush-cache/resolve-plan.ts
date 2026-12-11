import type {
  RushCachePolicy,
  RushCacheProvidersDefinition,
  RushCacheReference,
  RushCacheSpec,
} from "../model/rush-cache.ts";
import { buildGithubRushCacheReference } from "./github-reference.ts";
import { rushCacheImageName, rushCacheTag } from "./spec.ts";
export { isMissingRegistryImage as isMissingRushCacheImageError } from "../registry/missing-image.ts";

export const RUSH_CACHE_ARCHIVE_IMAGE_PATH = "/rush-cache/cache.tar.gz";
export const RUSH_CACHE_ARCHIVE_INPUT = "/run/rush-delivery-cache-input.tar.gz";
export const RUSH_CACHE_OUTPUT_DIR = "/run/rush-delivery-cache-output";
export const RUSH_CACHE_ARCHIVE_OUTPUT =
  RUSH_CACHE_OUTPUT_DIR + "/cache.tar.gz";
export const RUSH_CACHE_WORKDIR = "/workspace";

export type GithubRushCacheRegistryAuthPlan = {
  address: string;
  token: string;
  tokenSecretName: string;
  username: string;
};

export type GithubRushCacheResolvePlan = {
  reference: RushCacheReference;
  registryAuth: GithubRushCacheRegistryAuthPlan;
};

export function shouldPublishRushCache(
  policy: RushCachePolicy = "lazy",
): boolean {
  return policy === "lazy";
}

function requireHostEnv(
  hostEnv: Record<string, string>,
  name: string,
  context: string,
): string {
  const value = hostEnv[name];

  if (value === undefined || value.length === 0) {
    throw new Error(`${context} requires host env ${name}.`);
  }

  return value;
}

export function buildGithubRushCacheResolvePlan(
  spec: RushCacheSpec,
  providers: RushCacheProvidersDefinition,
  hostEnv: Record<string, string> = {},
): GithubRushCacheResolvePlan {
  const githubProvider = providers.providers.github;

  if (githubProvider === undefined) {
    throw new Error(
      "GitHub Rush cache provider metadata is required when provider is github.",
    );
  }

  const repository = requireHostEnv(
    hostEnv,
    githubProvider.repository_env,
    "GitHub Rush cache provider",
  );
  const token = requireHostEnv(
    hostEnv,
    githubProvider.token_env,
    "GitHub Rush cache provider",
  );
  const username = requireHostEnv(
    hostEnv,
    githubProvider.username_env,
    "GitHub Rush cache provider",
  );
  const reference = buildGithubRushCacheReference({
    imageName: rushCacheImageName(spec),
    imageNamespace: githubProvider.image_namespace,
    registry: githubProvider.registry,
    repository,
    tag: rushCacheTag(spec),
  });

  return {
    reference,
    registryAuth: {
      address: githubProvider.registry,
      token,
      tokenSecretName: "rush-cache-github-token",
      username,
    },
  };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function cacheMembers(paths: string[]) {
  if (paths.length === 0) {
    throw new Error("Rush cache archive requires at least one path.");
  }
  for (const path of paths) {
    if (
      path.startsWith("/") ||
      path.includes("\0") ||
      path.split("/").includes("..") ||
      path.split("/").every((part) => !part || part === ".")
    ) {
      throw new Error(
        "Rush cache requires paths inside the checkout, not the checkout root.",
      );
    }
  }
  // GNU tar recursively matches each literal directory operand. Asking it
  // for both a directory and an already matched descendant can end in
  // "Not found in archive". Preserve archive spelling (notably "./" in old
  // archives); only trailing slashes are insignificant to tar's matcher.
  const names = new Set(paths.map((path) => path.replace(/\/+$/u, "")));
  const roots = [...names].filter((name) => {
    for (
      let slash = name.lastIndexOf("/");
      slash >= 0;
      slash = name.lastIndexOf("/")
    ) {
      // Keep distinct spellings such as ./deps or deps/./lib in old archives.
      if (["", "."].includes(name.slice(slash + 1))) break;
      name = name.slice(0, slash);
      if (names.has(name)) return false;
    }
    return true;
  });
  return {
    declared: paths.map(shellQuote).join(" "),
    archive: roots.map(shellQuote).join(" "),
    // GNU tar credits the FIRST matching operand per archive header. The
    // more specific operand must precede its ancestor, even for an archive
    // produced by v0.11.0. Let tar fail if a declared member is absent.
    restore: [...names]
      .sort((a, b) => b.length - a.length)
      .map(shellQuote)
      .join(" "),
  };
}

function checkParents(members: string): string {
  // Refuse aliased cache roots. Links *within* a cache tree (e.g. pnpm)
  // remain symlinks: neither tar operation uses --dereference.
  return `for member in ${members}; do
    resolved=$(realpath -m -- "$member") && literal=$(realpath -ms -- "$member") &&
      test "$resolved" = "$literal" ||
      { echo 'Rush cache path traverses a symbolic link' >&2; exit 1; }
  done`;
}

function requireMembers(members: string): string {
  // Collapsing operands must not silently accept a missing declared child.
  return `for member in ${members}; do test -e "$member" || { echo 'Rush cache path is missing' >&2; exit 1; }; done`;
}

export function buildRushCacheArchiveCommand(paths: string[]): string {
  const members = cacheMembers(paths);
  return [
    "set -euo pipefail",
    `cd ${shellQuote(RUSH_CACHE_WORKDIR)}`,
    checkParents(members.declared),
    requireMembers(members.declared),
    [
      "tar",
      "--sort=name",
      "--mtime=@0",
      "--owner=0",
      "--group=0",
      "--numeric-owner",
      "-C",
      shellQuote(RUSH_CACHE_WORKDIR),
      "-cf",
      "-",
      "--",
      members.archive,
      "|",
      "gzip",
      "-9",
      "-n",
      ">",
      shellQuote(RUSH_CACHE_ARCHIVE_OUTPUT),
    ].join(" "),
    `printf '[rush-cache] created archive size: %s bytes\\n' "$(stat -c %s ${shellQuote(RUSH_CACHE_ARCHIVE_OUTPUT)})"`,
  ].join(" && ");
}

export function buildRushCacheRestoreCommand(paths: string[]): string {
  const members = cacheMembers(paths);
  return [
    "set -euo pipefail",
    `cd ${shellQuote(RUSH_CACHE_WORKDIR)}`,
    checkParents(members.declared),
    `printf '[rush-cache] restore archive size: %s bytes\\n' "$(stat -c %s ${shellQuote(RUSH_CACHE_ARCHIVE_INPUT)})"`,
    [
      "tar",
      "--no-same-owner",
      "-xzf",
      shellQuote(RUSH_CACHE_ARCHIVE_INPUT),
      "-C",
      shellQuote(RUSH_CACHE_WORKDIR),
      "--",
      members.restore,
    ].join(" "),
    checkParents(members.declared),
  ].join(" && ");
}
