import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { parse as parseYaml } from "yaml";

const execFileAsync = promisify(execFile);
const example = new URL(
  "../examples/oci-application-image-rush-repo/",
  import.meta.url,
);
const builder = new URL(
  "./scripts/build-oci-v081-matrix-fixture.mjs",
  import.meta.url,
);
const managed = "control-plane-api";
const distribution = "matrix-worker";

test("package-only OCI overlays preserve the managed plan and differ only by opt-in", async () => {
  const scratch = await mkdtemp(
    path.join(tmpdir(), "rd-package-only-fixture."),
  );
  try {
    const managedInputs = [
      ".dagger/deploy/services-mesh.yaml",
      `.dagger/deploy/targets/${managed}.yaml`,
      `.dagger/package/targets/${managed}.yaml`,
      "ci/oci-plan.json",
    ];
    const definitions: string[] = [];
    for (const mode of ["baseline", "opt-in"]) {
      const fixture = path.join(scratch, mode);
      await cp(example, fixture, {
        recursive: true,
        filter: (source) =>
          ![
            "common/temp",
            ".dagger/runtime",
            "apps/control-plane-api/.rush",
            "apps/control-plane-api/dist",
            "apps/control-plane-api/rush-logs",
          ].includes(path.relative(fileURLToPath(example), source)) &&
          path.basename(source) !== "node_modules",
      });
      await execFileAsync(process.execPath, [
        fileURLToPath(builder),
        `mixed-package-only-${mode}`,
        fixture,
      ]);
      const read = (file: string) => readFile(path.join(fixture, file), "utf8");
      for (const file of managedInputs) {
        assert.equal(
          await read(file),
          await readFile(new URL(file, example), "utf8"),
        );
      }
      assert.deepEqual(
        await readdir(path.join(fixture, ".dagger/deploy/targets")),
        [`${managed}.yaml`],
      );
      const rush = JSON.parse(await read("rush.json"));
      assert.deepEqual(
        rush.projects.map(
          (project: { packageName: string }) => project.packageName,
        ),
        [managed, distribution],
      );
      const lockfile = await read("common/config/rush/pnpm-lock.yaml");
      assert.ok(lockfile.includes(`file:projects/${distribution}.tgz`));
      const definition = await read(
        `.dagger/package/targets/${distribution}.yaml`,
      );
      definitions.push(definition);
      const parsed = parseYaml(definition);
      assert.equal(parsed.name, distribution);
      assert.equal(parsed.artifact.kind, "oci_image");
      assert.equal(parsed.artifact.image, distribution);
      assert.equal(parsed.artifact.context, `apps/${distribution}`);
      assert.equal(
        parsed.artifact.dockerfile,
        `apps/${distribution}/Dockerfile`,
      );
      assert.equal(
        parsed.delivery,
        mode === "opt-in" ? "package_only" : undefined,
      );
      const projectDir = path.join(fixture, "apps", distribution);
      await execFileAsync(process.execPath, ["scripts/build.mjs"], {
        cwd: projectDir,
      });
      await execFileAsync(process.execPath, ["scripts/build.mjs", "--check"], {
        cwd: projectDir,
      });
      const payload = await read(`apps/${distribution}/dist/payload.txt`);
      assert.equal(payload, await read(`apps/${distribution}/src/payload.txt`));
      assert.notEqual(payload, await read(`apps/${managed}/src/payload.txt`));
    }
    assert.equal(
      definitions[1].replace("delivery: package_only\n", ""),
      definitions[0],
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
