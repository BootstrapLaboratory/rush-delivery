// Project-owned workflow_dispatch fixture only. No registry, package name,
// suffix or cleanup endpoint can be supplied by a caller or recovery record.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

const env = process.env;
const [action, ...args] = process.argv.slice(2);
const owner = "BootstrapLaboratory/rush-delivery";
const managed = "matrix-worker",
  customer = "control-plane-api";
function requireThat(ok) {
  if (!ok) throw Error("unmet acceptance condition");
}
function privateWrite(file, value) {
  writeFileSync(file, value, { flag: "wx", mode: 0o600 });
}
async function main() {
  requireThat(
    env.GITHUB_REPOSITORY === owner &&
      env.GITHUB_ACTIONS === "true" &&
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      /^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? "") &&
      [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT].every((v) =>
        /^[1-9][0-9]*$/.test(v ?? ""),
      ),
  );
  const suffix = createHash("sha256")
    .update(
      [
        "package-only/v1",
        env.GITHUB_SHA,
        env.GITHUB_RUN_ID,
        env.GITHUB_RUN_ATTEMPT,
      ].join(":"),
    )
    .digest("hex")
    .slice(0, 32);
  const prefix = "bootstraplaboratory/rush-delivery-package-only-" + suffix;
  const record = path.join(
    env.RUNNER_TEMP,
    "rush-delivery-package-only-namespace.txt",
  );
  const recordBytes = `schema=rush-delivery-package-only/v1\nsha=${env.GITHUB_SHA}\nregistry=ghcr.io\nrepository_prefix=${prefix}\ntargets=matrix-worker,control-plane-api\n`;
  if (action === "prefix" && !args.length) {
    console.log(prefix);
    return;
  }
  requireThat(env.GITHUB_TOKEN);
  function api(method, target, versions = false) {
    const endpoint =
      "/orgs/bootstraplaboratory/packages/container/" +
      encodeURIComponent(prefix.split("/")[1] + "/" + target);
    const run = spawnSync(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        "--method",
        method,
        "--include",
        "-H",
        "X-GitHub-Api-Version: 2022-11-28",
        endpoint + (versions ? "/versions?per_page=100" : ""),
      ],
      {
        env: {
          PATH: env.PATH,
          XDG_STATE_HOME: env.RUNNER_TEMP,
          XDG_CONFIG_HOME: env.RUNNER_TEMP,
          GH_TOKEN: env.GITHUB_TOKEN,
          GH_HOST: "github.com",
        },
        encoding: "utf8",
          timeout: 20000,
        killSignal: "SIGKILL",
        maxBuffer: 1024 * 1024,
      },
    );
    requireThat(!run.error && run.signal === null);
    const response = run.stdout.replaceAll("\r\n", "\n");
    const status = /^HTTP\/[\d.]+ (\d{3})\b/.exec(response)?.[1];
    if (run.status !== 0 && status === "404") return null;
    requireThat(
      run.status === 0 && status === (method === "DELETE" ? "204" : "200"),
    );
    if (method === "DELETE") return true;
    const split = response.indexOf("\n\n");
    requireThat(
      split > 0 && !/^link:.*rel="next"/im.test(response.slice(0, split)),
    );
    return JSON.parse(response.slice(split + 2));
  }
  function inventory(target) {
    const pkg = api("GET", target);
    if (pkg === null) return null;
    requireThat(pkg.visibility === "private");
    const versions = api("GET", target, true);
    requireThat(
      Array.isArray(versions) && versions.length > 0 && versions.length < 100,
    );
    return versions
      .map((v) => {
        requireThat(
          Number.isSafeInteger(v.id) &&
            /^sha256:[a-f0-9]{64}$/.test(v.name) &&
            Array.isArray(v.metadata?.container?.tags) &&
            v.metadata.container.tags.every((t) => typeof t === "string"),
        );
        return {
          id: v.id,
          digest: v.name,
          tags: v.metadata.container.tags.sort(),
        };
      })
      .sort((a, b) => a.id - b.id);
  }
  async function stable(read) {
    // Account for registry indexing delay; never retry a Package or DELETE.
    let previous;
    for (let i = 0; i < 6; i++) {
      try {
        const current = read();
        if (isDeepStrictEqual(current, previous)) return current;
        previous = current;
      } catch {
        previous = undefined;
      }
      if (i < 5) await delay(2000);
    }
    throw Error("registry did not converge");
  }
  if (action === "register" && !args.length) {
    await stable(() => {
      requireThat(inventory(managed) === null && inventory(customer) === null);
      return true;
    });
    privateWrite(record, recordBytes);
    return;
  }
  if (
    action === "recover" &&
    !args.length &&
    !lstatSync(record, { throwIfNoEntry: false })
  )
    return;
  requireThat(
    lstatSync(record).isFile() && readFileSync(record, "utf8") === recordBytes,
  );
  if (action === "recover" && !args.length) {
    let failed = false;
    for (const target of [managed, customer]) {
      try {
        let deletionAttempted = false;
        // A write may become visible after the first 404. Keep looking during
        // the settling window; once visible, request exactly one deletion.
        // Do not swallow a failed or ambiguous DELETE in the read retry loop.
        let absence = 0;
        for (let attempt = 0; attempt < 5 && absence < 3; attempt++) {
          let current;
          try {
            current = api("GET", target);
          } catch {
            absence = 0;
          }
          if (current === null) {
            absence++;
          } else if (current !== undefined) {
            absence = 0;
            if (!deletionAttempted) {
              deletionAttempted = true;
              api("DELETE", target);
            }
          }
          if (absence < 3 && attempt < 4) await delay(2000);
        }
        requireThat(absence === 3);
      } catch {
        failed = true;
      }
    }
    requireThat(!failed);
    console.log(
      "Package-only recovery: 0 remaining packages across 2 registered coordinates.",
    );
    return;
  }
  requireThat(
    ["managed", "customer", "unchanged"].includes(action) && args.length === 2,
  );
  const [bundle, scratch] = args;
  const target = action === "managed" ? managed : customer;
  const manifest = JSON.parse(
    readFileSync(
      path.join(bundle, ".dagger/runtime/package-manifest.json"),
      "utf8",
    ),
  );
  const image = manifest.artifacts[target];
  requireThat(
    manifest.schema_version === "rush-delivery-package-manifest/v2" &&
      Object.keys(manifest.artifacts).length === 1 &&
      image.kind === "oci_image" &&
      image.image === target &&
      image.source_revision === env.GITHUB_SHA &&
      image.status === "published" &&
      /^sha256:[a-f0-9]{64}$/.test(image.digest) &&
      image.repository === "ghcr.io/" + prefix + "/" + target &&
      image.reference === image.repository + "@" + image.digest,
  );
  function published(versions) {
    const tag = "sha-" + env.GITHUB_SHA;
    const hex = image.digest.slice(7);
    const allowed = [tag, "sha256-" + hex + ".sig", "sha256-" + hex + ".att"];
    requireThat(
      versions?.length >= 3 &&
        versions.some(
          (v) => v.digest === image.digest && v.tags.includes(tag),
        ) &&
        allowed.every(
          (t) => versions.filter((v) => v.tags.includes(t)).length === 1,
        ) &&
        versions.every((v) => v.tags.every((t) => allowed.includes(t))),
    );
  }
  const managedFile = path.join(scratch, "managed.inventory.json");
  const customerFile = path.join(scratch, "customer.inventory.json");
  const snapshot = await stable(() => {
    const m = inventory(managed),
      c = inventory(customer);
    if (action === "managed") {
      published(m);
      requireThat(c === null);
    } else {
      requireThat(
        isDeepStrictEqual(JSON.parse(readFileSync(managedFile, "utf8")), m),
      );
      published(c);
    }
    return [m, c];
  });
  if (action === "managed")
    privateWrite(managedFile, JSON.stringify(snapshot[0]));
  else if (action === "customer")
    privateWrite(customerFile, JSON.stringify(snapshot[1]));
  else
    requireThat(
      isDeepStrictEqual(
        JSON.parse(readFileSync(customerFile, "utf8")),
        snapshot[1],
      ),
    );
  console.log(
    `Package-only inventory (${action}): managed=1 customer=${snapshot[1] === null ? 0 : 1}.`,
  );
}

main().catch(() => {
  console.error(
    "Package-only registry boundary or inventory assertion failed.",
  );
  process.exitCode = 1;
});
