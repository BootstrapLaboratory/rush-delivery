export function checkout(repo: string, sha: string, init: false): Buffer;
export function git(
  repo: string,
  args: string[],
  extra?: Record<string, string>,
): Buffer;
export function validate(bytes: Buffer): Buffer;
export function scope(params: {
  sha: string;
  target: string;
  module: string;
  repository: string;
  kind?: string;
}): object;
export function tagSnapshot(repo: string): string;
export function receipt(selection: object, bytes: Buffer, tags: string): string;
