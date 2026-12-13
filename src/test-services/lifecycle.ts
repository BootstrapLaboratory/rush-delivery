import { parseConfigFileTextToJson } from "typescript";

export async function bounded<T>(
  work: Promise<T>,
  seconds: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("deadline")), seconds * 1000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// A local deadline does not cancel an in-flight remote Start. Even in that
// case, issue Stop *after* Start settles. Never authorize a handoff while
// closure is unconfirmed. The session owns the lease if the client is lost.
export type OwnedLease = {
  started: Promise<unknown>;
  stop: () => Promise<unknown>;
};
export async function finishGate(
  owned: OwnedLease[],
  primary?: string,
  seconds = 15,
) {
  const results = await Promise.allSettled(
    owned.map(({ started, stop }) =>
      bounded(started.catch(() => undefined).then(stop), seconds),
    ),
  );
  const reasons = [
    primary,
    ...(results.some((r) => r.status === "rejected")
      ? ["service-cleanup"]
      : []),
  ].filter(Boolean);
  if (reasons.length)
    throw Error("Managed test gate failed: " + reasons.join("; ") + ".");
}

// Phased/incremental commands need a separate scheduling qualification.
export function assertAlwaysRuns(text: string) {
  try {
    const parsed = parseConfigFileTextToJson("command-line.json", text);
    if (parsed.error) throw Error();
    const cfg = parsed.config;
    const cmds = cfg.commands.filter(
      (c: { name: string }) => c.name === "test",
    );
    if (
      cmds.length === 1 &&
      cmds[0].commandKind === "bulk" &&
      (cmds[0].incremental === false || cmds[0].incremental === undefined) &&
      !cfg.extends &&
      !cmds[0].watchForChanges
    )
      return;
  } catch {}
  throw Error(
    "Managed test services require a non-incremental bulk Rush test command.",
  );
}
