// Publish only to a disposable registry in the named candidate engine's network
// namespace. Independently fetch the manifest and every referenced blob; never
// treat a Dagger re-export or an unverified tag as the published bytes.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import assert from "node:assert/strict";
import { requireCandidateHost } from "./candidate-host.mjs";
const script = fileURLToPath(import.meta.url);
function cmd(name, args, options = {}) {
  const r = spawnSync(name, args, {
    timeout: 150000,
    maxBuffer: 16 << 20,
    ...options,
  });
  if (r.status !== 0)
    throw Error("Local diagnostic image readback failed at " + name);
  return r.stdout;
}
export async function checkPublished(f, dest, needles) {
  requireCandidateHost();
  const engine = process.env.DAGGER_ENGINE.slice("container+docker://".length);
  const addr = "127.0.0.1:" + (35000 + (randomBytes(2).readUInt16BE() % 19000));
  const reg = cmd("docker", [
    "create",
    "--network",
    "container:" + engine,
    "-e",
    "REGISTRY_HTTP_ADDR=" + addr,
    "registry:2.8.3",
  ])
    .toString()
    .trim();
  try {
    cmd("docker", ["start", reg]);
    const name = "fixture/diagnostic-" + randomBytes(6).toString("hex");
    const context = path.join(dest, "apps/control-plane-api");
    const ref = cmd(
      "dagger",
      [
        "-W",
        path.join(f.scratch, "ws"),
        "-M",
        "--silent",
        "run",
        "node",
        script,
        "publish",
        context,
        addr + "/" + name + ":test",
      ],
      { cwd: path.dirname(script) },
    )
      .toString()
      .trim();
    const pin = ref.split("@").at(-1);
    assert.match(pin, /^sha256:[0-9a-f]{64}$/);
    function get(route, digest) {
      assert.match(digest, /^sha256:[0-9a-f]{64}$/);
      const bytes = cmd("docker", [
        "exec",
        reg,
        "wget",
        "-qO-",
        "--header",
        "Accept: application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json",
        "http://" + addr + "/v2/" + name + "/" + route + "/" + digest,
      ]);
      assert.equal(
        "sha256:" + createHash("sha256").update(bytes).digest("hex"),
        digest,
      );
      return bytes;
    }
    const manifest = JSON.parse(get("manifests", pin));
    assert(manifest.config && manifest.layers.length);
    const config = get("blobs", manifest.config.digest);
    let payload = false;
    const inspect = (b) => {
      for (const n of needles)
        assert(!b.includes(n), "private bytes in published image");
    };
    inspect(config);
    const expected = fs.readFileSync(path.join(context, "dist/payload.txt"));
    for (const layer of manifest.layers) {
      const raw = get("blobs", layer.digest);
      const data = layer.mediaType.endsWith("gzip")
        ? gunzipSync(raw, { maxOutputLength: 16 << 20 })
        : layer.mediaType.endsWith("zstd")
          ? zstdDecompressSync(raw, { maxOutputLength: 16 << 20 })
          : raw;
      inspect(data);
      payload ||= data.includes(expected);
    }
    assert(expected.length > 0 && payload);
    console.log("Passed local registry immutable config/layer readback.");
  } finally {
    cmd("docker", ["rm", "-fv", reg]);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { dag, connection } = await import("../../../clients/dagger/core.js");
  assert.equal(process.argv[2], "publish");
  assert.match(
    process.argv[4],
    /^127\.0\.0\.1:[0-9]{5}\/fixture\/diagnostic-[0-9a-f]{12}:test$/,
  );
  await connection(async () => {
    assert.equal(await dag.version(), "v1.0.0-beta.32+1a5c6d85");
    const image = dag.host().directory(process.argv[3]).dockerBuild();
    console.log(await image.publish(process.argv[4]));
  });
}
