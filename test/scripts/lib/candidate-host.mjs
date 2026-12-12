import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// For maintainer programs that launch the CLI, not SDK callbacks deliberately
// attached to an already guarded `dagger run` session.
export function requireCandidateHost() {
  execFileSync(
    "bash",
    [
      fileURLToPath(new URL("candidate-engine.sh", import.meta.url)),
      "--require-host",
    ],
    { stdio: "inherit" },
  );
}
