export const dependency: string;
export const stages: readonly string[];
export function consumerCliEnv(hostEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv;

export function prepareConsumer(mode: "fresh" | "existing" | "v1" | "absent"): {
  readonly scratch: string;
  readonly repo: string;
  readonly sha: string;
  readonly ids: readonly [number, number];
  write(name: string, contents: string | Buffer): void;
  cmd(command: string, args: string[]): string;
  git(...args: string[]): string;
  cleanup(): void;
};

export function fingerprint(
  repo: string,
  options?: { exceptRootLock?: boolean },
): string;
