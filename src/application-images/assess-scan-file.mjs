import { readFile } from "node:fs/promises";
import { assessGrypeReport } from "./scan-policy.ts";

// Keep raw bytes inside the evidence boundary, including on JSON errors.
try {
  const report = JSON.parse(await readFile("/report", "utf8"));
  const assessment = assessGrypeReport(
    report,
    process.argv[2].split(","),
    process.argv[3],
  );
  process.stdout.write(JSON.stringify(assessment));
} catch {
  process.exitCode = 1;
}
