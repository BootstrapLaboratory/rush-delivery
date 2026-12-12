export function lockRows(bytes: Buffer): unknown[];
export function generatedLock(dir: string): Buffer;
export function committedLock(dir: string, sha: string): Buffer;
export function verifyAfter(dir: string, expected: Buffer): void;
export function seedWorkspace(dir: string, bytes: Buffer): void;
