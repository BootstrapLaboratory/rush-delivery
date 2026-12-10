import { readFile } from "node:fs/promises";
import { assessGrypeReport } from "./scan-policy.ts";

// Keep raw bytes inside the evidence boundary, including on JSON errors.
try {
  const report = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(await readFile("/report")),
  );
  const assessment = assessGrypeReport(
    report,
    process.argv[2].split(","),
    process.argv[3],
  );
  process.stdout.write(JSON.stringify(assessment));
} catch {
  process.exitCode = 1;
}
