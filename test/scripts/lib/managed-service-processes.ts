// Moby filters ps rows by PID; Podman can also accept a command-only table.
// Fail closed if the engine does not return the requested projection.
export const processColumns = "pid,comm";
export function servicesStopped(table: string): boolean {
  const [header, ...rows] = table.trim().split(/\r?\n/);
  if (!/^PID\s+(?:COMMAND|CMD|COMM)$/.test(header.trim()) || !rows.length)
    return false;
  return rows.every((row) => {
    const match = /^\s*\d+\s+(.+?)\s*$/.exec(row);
    return match && !["postgres", "redis-server"].includes(match[1]);
  });
}
