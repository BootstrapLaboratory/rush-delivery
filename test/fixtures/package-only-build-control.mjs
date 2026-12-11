// Installed into the synthetic worker's scripts directory by the engine test.
import { readFile, writeFile } from "node:fs/promises";

const definition = new URL(
  "../../../.dagger/package/targets/matrix-worker.yaml",
  import.meta.url,
);
const original = await readFile(definition, "utf8");
await writeFile(
  definition,
  original
    .replace("image: matrix-worker", "image: control-plane-api")
    .replace("delivery: package_only\n", ""),
);
