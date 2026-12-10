import { readFile } from "node:fs/promises";
import { assessGrypeReport } from "./scan-policy.ts";

// File/engine failures are not malformed Grype reports. Parse errors return
// a fixed protocol result; launch/read/module failures produce no assessment.
const bytes = await readFile("/report");
try {
  const report = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  const assessment = assessGrypeReport(
    report,
    process.argv[2].split(","),
    process.argv[3],
  );
  process.stdout.write(JSON.stringify({ kind: "assessed", assessment }));
} catch {
  process.stdout.write('{"kind":"invalid"}');
}
