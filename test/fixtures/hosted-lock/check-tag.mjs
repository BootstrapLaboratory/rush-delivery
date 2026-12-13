import { execFileSync } from "node:child_process";

// Both the verifier and the real consumer must supply reachable tag refs.
const version = execFileSync(
  "git",
  ["describe", "--tags", "--match", "rd-lock-fixture-base"],
  { encoding: "utf8" },
).trim();
if (!/^rd-lock-fixture-base(?:-\d+-g[0-9a-f]+)?$/.test(version))
  throw new Error("Missing synthetic consumer version tag");
