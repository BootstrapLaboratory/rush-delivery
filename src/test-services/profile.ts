import { Ajv2020 } from "ajv/dist/2020.js";
import { parseDocument, visit, isAlias, isMap, isScalar } from "yaml";
import schema from "./rush-test-services.schema.json" with { type: "json" };
import type { MetadataContractRepository } from "../metadata/metadata-contract.ts";

export const profilePath = ".dagger/test-services/rush.yaml";
type Preload = { tag: string; source: string };
export type TestService = {
  image: string;
  port: number;
  secret_env?: Record<string, string>;
  files?: { source: string; mount: string }[];
  command?: string[];
  ready: { argv: string[]; stdout_equals?: string; timeout_seconds: number };
};
export type Profile = {
  when_any_managed_root: string[];
  platform: "linux/amd64";
  bootstrap_passwords?: string[];
  generate_passwords?: string[];
  services?: Record<string, TestService>;
  test_urls?: Record<
    string,
    {
      service: string;
      scheme: "redis" | "postgresql";
      user?: string;
      password: string;
      path: string;
    }
  >;
  docker_engine?: { preload: Preload[] };
};
type Profiles = Record<string, Profile>;
// Check declarations even if a particular dry run did not resolve the input.
export function assertTestProjectionBoundary(
  profile: Profile,
  names: Set<string>,
) {
  for (const name of [
    "DOCKER_HOST",
    "RD_TEST_INVOCATION",
    ...Object.keys(profile.test_urls ?? {}),
  ])
    if (names.has(name))
      throw new Error(
        "Managed test input conflicts with a selected environment projection.",
      );
}
const valid = new Ajv2020({
  strictRequired: false,
  ownProperties: true,
}).compile<{ version: string; profiles: Profiles }>(schema);
function refuse(code: string): never {
  throw new Error(profilePath + ": " + code);
}
const reserved =
  /^(?:HOME$|PATH$|SHELL$|USER$|LOGNAME$|TMP(?:DIR)?$|TEMP$|ENV$|BASH_ENV$|IFS$|PWD$|OLDPWD$|CDPATH$|SHELLOPTS$|BASHOPTS$|PYTHON|FAILURE_MODE$|GIT_SHA$|DRY_RUN$|(?:ARTIFACT|RD|DAGGER|DOCKER|LD|DYLD|NODE|NPM|RUSH|PNPM|YARN|GIT|BASH|XDG|COSIGN|GITHUB|SSH|AWS|AZURE|GOOGLE|KUBERNETES)_)/;
export function parseProfiles(
  input: string,
  roots: readonly string[],
): Profiles {
  let data: unknown;
  try {
    const doc = parseDocument(input, { uniqueKeys: true });
    if (doc.errors.length || doc.warnings.length) throw Error();
    visit(doc, (_, n) => {
      if (isScalar(n) && typeof n.value === "string" && n.value.includes("\0"))
        throw Error();
      if (
        isAlias(n) ||
        (n &&
          typeof n === "object" &&
          (("anchor" in n && n.anchor) || ("tag" in n && n.tag)))
      )
        throw Error();
      if (
        isMap(n) &&
        n.items.some(
          (p) =>
            !isScalar(p.key) ||
            typeof p.key.value !== "string" ||
            ["<<", "constructor", "prototype", "__proto__"].includes(
              p.key.value,
            ),
        )
      )
        throw Error();
    });
    data = doc.toJS();
  } catch {
    return refuse("invalid-yaml");
  }
  if (!valid(data)) return refuse("invalid-shape");
  for (const p of Object.values(data.profiles)) {
    if (p.when_any_managed_root.some((n) => !roots.includes(n)))
      refuse("unknown-managed-root");
    const apps = new Set(p.generate_passwords);
    const all = [...(p.bootstrap_passwords ?? []), ...apps],
      owners = new Map<string, string>();
    if (new Set(all).size !== all.length) refuse("duplicate-password");
    for (const [alias, s] of Object.entries(p.services ?? {})) {
      if (alias === "test-engine") refuse("reserved-alias");
      const mounts = (s.files ?? []).map((f) => f.mount);
      if (
        mounts.some((m, i) =>
          mounts.some(
            (other, j) => i !== j && (other === m || other.startsWith(m + "/")),
          ),
        )
      )
        refuse("mount-conflict");
      for (const [name, id] of Object.entries(s.secret_env ?? {})) {
        if (
          reserved.test(name) ||
          !all.includes(id) ||
          (owners.has(id) && owners.get(id) !== alias)
        )
          refuse("invalid-secret-binding");
        owners.set(id, alias);
      }
    }
    if (all.some((k) => !owners.has(k))) refuse("unused-password");
    for (const [name, url] of Object.entries(p.test_urls ?? {})) {
      if (
        reserved.test(name) ||
        !apps.has(url.password) ||
        owners.get(url.password) !== url.service ||
        (url.scheme === "postgresql" && !url.user)
      )
        refuse("invalid-url-binding");
    }
    const tags = new Set<string>();
    for (const { tag, source } of p.docker_engine?.preload ?? []) {
      const full = tag.includes("/") ? tag : "library/" + tag;
      const canonical = full.split("/")[0].includes(".")
        ? full
        : "docker.io/" + full;
      if (tags.has(canonical)) refuse("duplicate-preload");
      tags.add(canonical);
      const sourceName = source.split("@")[0];
      if (
        sourceName !== canonical &&
        sourceName !== canonical.replace(/:[^/]+$/, "")
      )
        refuse("preload-reference-mismatch");
    }
  }
  return data.profiles;
}

// Enumerate the verified parent: false from a regular-file check alone cannot
// distinguish a missing file from a dangling link or a special file.
async function checked(
  repo: MetadataContractRepository,
  path: string,
  optional: boolean,
) {
  let base = ".";
  const parts = path.split("/");
  for (const [i, name] of parts.entries()) {
    if (
      !(await repo.entries(base)).some(
        (entry) => entry.replace(/\/$/, "") === name,
      )
    ) {
      if (optional) return false;
      throw Error();
    }
    base = parts.slice(0, i + 1).join("/");
    if (
      (await repo.isSymlink(base)) ||
      !(await repo.exists(base, i === parts.length - 1 ? "file" : "directory"))
    )
      throw Error();
  }
  return true;
}
export async function readProfiles(
  repo: MetadataContractRepository,
  roots: string[],
): Promise<Profiles | undefined> {
  let source: string;
  try {
    if (!(await checked(repo, profilePath, true))) return;
    source = await repo.readTextFile(profilePath);
  } catch {
    return refuse("unreadable-profile");
  }
  const profiles = parseProfiles(source, roots);
  try {
    const seen = new Set<string>();
    for (const p of Object.values(profiles))
      for (const s of Object.values(p.services ?? {}))
        for (const f of s.files ?? []) {
          const path = ".dagger/test-services/" + f.source;
          if (!seen.has(path)) {
            await checked(repo, path, false);
            await repo.readTextFile(path);
            seen.add(path);
          }
        }
  } catch {
    return refuse("invalid-setup-file");
  }
  return profiles;
}
export function selectProfile(
  profiles: Profiles | undefined,
  roots: readonly string[],
  allowed: boolean,
  socket: boolean,
) {
  const matches = Object.entries(profiles ?? {}).filter(([, p]) =>
    p.when_any_managed_root.some((r) => roots.includes(r)),
  );
  if (matches.length > 1)
    refuse(
      "ambiguous profiles: " +
        matches
          .map(([id]) => id)
          .sort()
          .join(", "),
    );
  const profile = matches[0]?.[1];
  if (profile && !allowed) refuse("test-services-not-authorized");
  if (profile?.docker_engine && !socket)
    throw new Error(
      "The selected test profile requires an explicitly supplied OCI endpoint. No test engine socket was supplied.",
    );
  return profile;
}
