// dagger run node test/scripts/run-rush-cache-archive.mjs
// Archive-format and path-scope controls only; no registry claims.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { connect } from "../../clients/dagger/core.js";
import { parseRushToolchain } from "../../src/rush-toolchain/parse.ts";
import {
  buildRushCacheArchiveCommand,
  buildRushCacheRestoreCommand,
  RUSH_CACHE_OUTPUT_DIR,
  RUSH_CACHE_ARCHIVE_INPUT,
  RUSH_CACHE_ARCHIVE_OUTPUT,
} from "../../src/rush-cache/resolve-plan.ts";

const image = parseRushToolchain(
  readFileSync(
    new URL("../fixtures/rush-toolchain-run-as.yaml", import.meta.url),
    "utf8",
  ),
).base_image;
await connect(async (client) => {
  const owner = "1001:1002",
    member = "common/temp/a b'c";
  const fresh = () =>
    client
      .container()
      .from(image)
      .withDirectory(
        "/workspace",
        client.directory().withNewFile("outside", "unchanged"),
        { owner },
      )
      .withUser(owner)
      .withWorkdir("/workspace");
  const producer = fresh()
    .withExec(["mkdir", "-p", member])
    .withExec(["touch", member + "/ok", "outside"])
    .withMountedDirectory(RUSH_CACHE_OUTPUT_DIR, client.directory(), { owner });
  const warm = producer
    .withExec([
      "bash",
      "-lc",
      buildRushCacheArchiveCommand([member, "outside"]),
    ])
    .file(RUSH_CACHE_ARCHIVE_OUTPUT);
  const restore = fresh().withMountedFile(RUSH_CACHE_ARCHIVE_INPUT, warm);
  // Restore only the current declaration, even when the previous tag had
  // additional members. Never extract the archive over an aliased parent.
  const narrow = restore
    .withNewFile("/workspace/outside", "new", { owner })
    .withExec(["bash", "-lc", buildRushCacheRestoreCommand([member])]);
  assert.equal(await narrow.file("/workspace/outside").contents(), "new");
  assert.equal(
    await narrow.file("/workspace/" + member + "/ok").contents(),
    "",
  );
  // v0.11.0 archived every operand, including descendants. The redundant
  // header can be a hard link; verify the bytes, and never restore siblings.
  const child = member + "/nested",
    data = child + "/data";
  const tree = producer
    .withExec(["mkdir", "-p", child])
    .withExec(["sh", "-ec", 'printf payload > "$1"', "write", data]);
  const overlapping = [member + "/", child, data];
  const legacy = tree
    .withExec([
      "bash",
      "-ec",
      'set -o pipefail; tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C /workspace -cf - "$@" | gzip -9 -n > /tmp/legacy.tgz',
      "old-writer",
      ...overlapping,
      "outside",
    ])
    .file("/tmp/legacy.tgz");
  const candidate = tree
    .withExec([
      "bash",
      "-lc",
      buildRushCacheArchiveCommand([...overlapping, "outside"]),
    ])
    .file(RUSH_CACHE_ARCHIVE_OUTPUT);
  for (const archive of [legacy, candidate]) {
    const input = fresh()
      .withMountedFile(RUSH_CACHE_ARCHIVE_INPUT, archive)
      .withNewFile("/workspace/outside", "must survive", { owner });
    const restored = input.withExec([
      "bash",
      "-lc",
      buildRushCacheRestoreCommand(overlapping),
    ]);
    assert.equal(
      await restored.file("/workspace/" + data).contents(),
      "payload",
    );
    assert.equal(
      await restored.file("/workspace/outside").contents(),
      "must survive",
    );
    assert.equal(
      await restored.withExec(["stat", "-c", "%u:%g", data]).stdout(),
      owner + "\n",
    );
    // A pre-existing file is not proof of membership in the archive.
    await assert.rejects(
      input
        .withExec(["mkdir", "-p", child + "/absent"])
        .withExec([
          "bash",
          "-lc",
          buildRushCacheRestoreCommand([...overlapping, child + "/absent"]),
        ])
        .sync(),
      (error) => error.stderr?.includes("Not found in archive"),
    );
  }
  for (const [container, command] of [
    [producer, buildRushCacheArchiveCommand],
    [restore, buildRushCacheRestoreCommand],
  ]) {
    const aliased = container.withExec(["ln", "-s", "/tmp", "via-temp"]);
    await assert.rejects(
      async () =>
        aliased.withExec(["bash", "-lc", command(["via-temp/cached"])]).sync(),
      (e) => e.stderr?.includes("Rush cache path traverses a symbolic link"),
    );
    const nestedAlias = container
      .withExec(["mkdir", "-p", "outer"])
      .withExec(["ln", "-s", "/tmp", "outer/alias"]);
    await assert.rejects(
      nestedAlias
        .withExec(["bash", "-lc", command(["outer", "outer/alias"])])
        .sync(),
      (e) => e.stderr?.includes("Rush cache path traverses a symbolic link"),
    );
  }
});
console.log("Rush archive path and restore-scope controls passed.");
