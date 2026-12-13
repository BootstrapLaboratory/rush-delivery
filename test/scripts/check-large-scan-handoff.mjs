// Disposable fixture only. Do not publish, sign, or replace a real manifest.
import { execFileSync } from "node:child_process";
import {
  openSync,
  closeSync,
  writeSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  createReadStream,
  statSync,
} from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const [moduleDir, fixture, sha] = process.argv.slice(2);
const target = "control-plane-api";
const runtime = path.join(fixture, ".dagger/runtime");
const evidence = path.join(runtime, "evidence", target);
mkdirSync(evidence, { recursive: true });
const report = path.join(fixture, "ci/fixture-report.json");
writeFileSync(path.join(fixture, "ci/fixture-mode"), "allowed");
// Add a test entrypoint only to the fixture module. Use the actual prepare
// function and production checksum; bypass *only* registry finalization.
const index = path.join(moduleDir, "src/index.ts");
const anchor = "export class RushDelivery {";
const source = readFileSync(index, "utf8");
if (!source.includes(anchor)) throw Error("fixture module boundary changed");
writeFileSync(
  index,
  'import { prepareApplicationImage } from "./application-images/package-image.ts";\nimport { sha256File } from "./application-images/evidence-hash.ts";\n' +
    source.replace(
      anchor,
      anchor +
        `
  @func({ cache: "never" })
  async fixtureScanDigest(repo: Directory, gitSha: string, allowUnknown: boolean = false): Promise<string> {
    const prepared=await prepareApplicationImage(repo,"control-plane-api",{
      context:"apps/control-plane-api", dockerfile:"apps/control-plane-api/Dockerfile",
      platform:"linux/amd64", image:"control-plane-api", scan:{fail_on:["high","critical"],on_unknown:allowUnknown ? "allow" : "block"}
    },{gitSha});
    return sha256File(prepared.scan);
  }`,
    ),
);
// beta.32 uses a generated dispatch table and entrypoint. A new decorated
// method alone is not callable. Regenerate only the disposable module, with
// the same pinned SDK and bounded input policy as the production module.
execFileSync("bash", [
  fileURLToPath(new URL("./regenerate-module.sh", import.meta.url)),
  "--write", moduleDir,
], { stdio: ["ignore", "ignore", "inherit"], timeout: 600_000 });
function call(args) {
  try {
    return execFileSync(
      "dagger",
      ["--silent", "-m", moduleDir, "call", ...args],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600_000 },
    );
  } catch (error) {
    // Never let Node print captured Dagger output or the original command.
    if (String(error.stderr).includes("does not match manifest digest"))
      throw new Error("fixture-evidence-mismatch");
    throw new Error(
      "Large-report engine command failed outside the integrity gate.",
    );
  }
}
const unknown = Buffer.from(
  '{"matches":[{"vulnerability":{"id":"fixture-unrated","severity":"Unknown"}}]}\n',
);
writeFileSync(report, unknown);
const digestArgs = [
  "fixture-scan-digest",
  "--repo=" + fixture,
  "--git-sha=" + sha,
];
if (
  call([...digestArgs, "--allow-unknown=true"]).trim() !==
  "sha256:" + createHash("sha256").update(unknown).digest("hex")
)
  throw Error("Explicit Unknown exception did not prepare the original bytes.");
const fd = openSync(report, "w", 0o600);
writeSync(fd, '{"matches":[]}\n');
const spaces = Buffer.alloc(1024 * 1024, 32);
for (let i = 0; i < 129; i++) writeSync(fd, spaces);
closeSync(fd);
const hash = createHash("sha256");
for await (const chunk of createReadStream(report)) hash.update(chunk);
const expected = "sha256:" + hash.digest("hex");
if (
  call([
    "fixture-scan-digest",
    "--repo=" + fixture,
    "--git-sha=" + sha,
  ]).trim() !== expected
)
  throw Error("Large scan raw hash mismatch");
const manifest = JSON.parse(
  readFileSync(
    path.join(
      moduleDir,
      "test/fixtures/oci-contract/restored-v091-manifest.json",
    ),
    "utf8",
  ),
);
const artifact = manifest.artifacts["control-plane"];
manifest.artifacts = { [target]: artifact };
artifact.image = target;
artifact.source_revision = sha;
for (const name of ["provenance", "sbom", "scan"]) {
  const item = artifact.evidence[name];
  item.path = item.path.replace("/control-plane/", "/" + target + "/");
  if (name === "scan") {
    const { renameSync } = await import("node:fs");
    renameSync(report, path.join(fixture, item.path));
    item.digest = expected;
  } else {
    const bytes = Buffer.from("{}\n");
    writeFileSync(path.join(fixture, item.path), bytes);
    item.digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
  }
}
const handoff = path.join(runtime, "package-manifest.json");
writeFileSync(handoff, JSON.stringify(manifest));
const args = [
  "deploy-release",
  "--repo=" + fixture,
  "--dry-run=false",
  "--git-sha=" + sha,
  '--release-targets-json=["control-plane-api"]',
  "--package-manifest-file=" + handoff,
];
if (!call(args).includes(target))
  throw Error("Large-report deployment did not complete");
const scan = path.join(fixture, artifact.evidence.scan.path);
const update = openSync(scan, "r+");
writeSync(update, Buffer.from("\t"), 0, 1, statSync(scan).size - 1);
closeSync(update);
try {
  call(args);
} catch (error) {
  if (error.message === "fixture-evidence-mismatch") {
    console.log(
      "Verified 129 MiB raw scan, successful Deploy and same-size one-byte rejection.",
    );
    process.exit(0);
  }
  throw Error(
    "Large-report Deploy failed outside the required integrity gate.",
  );
}
throw Error("Deploy accepted altered evidence");
