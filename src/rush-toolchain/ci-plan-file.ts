import { dag, type Container, type Directory } from "@dagger.io/dagger";
import { formatCiPlan } from "../ci-plan/parse-ci-plan.ts";
import type { CiPlan } from "../model/ci-plan.ts";
import { loadOptionalRushToolchain } from "./load.ts";

const directory = "/workspace/.dagger/runtime";
const path = directory + "/ci-plan.json";

export async function withRushCiPlan(
  repo: Directory,
  container: Container,
  plan: CiPlan,
): Promise<Container> {
  const contents = formatCiPlan(plan);
  if (
    (await loadOptionalRushToolchain(repo))?.version !==
    "rush-delivery-rush-toolchain/v2"
  ) {
    return container.withNewFile(path, contents);
  }
  // Create both the directory and file as the execution account. Replace the
  // leaf atomically: never open an existing checkout-controlled link for write.
  const input = "/run/rush-delivery-ci-plan-input";
  return container
    .withMountedFile(
      input,
      dag.directory().withNewFile("plan", contents).file("plan"),
    )
    .withExec(
      [
        "/bin/sh",
        "-ec",
        `test "$(realpath -m "$1")" = "$1" || { echo 'Rush run_as: noncanonical CI plan directory' >&2; exit 1; }
     mkdir -p "$1"
     tmp=$(mktemp "$1/.ci-plan.XXXXXXXX")
     trap 'rm -f -- "$tmp"' EXIT
     cat "$3" > "$tmp"
     chmod 0644 "$tmp"
     mv -Tf -- "$tmp" "$2"`,
        "rush-ci-plan",
        directory,
        path,
        input,
      ],
      { expand: false },
    )
    .withoutMount(input);
}
