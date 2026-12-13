// Shared by the isolated collector and the operator's standalone receiver.
export const cap = 64 * 1024,
  maxPackages = 32,
  maxBody = 6 * 1024 * 1024;
export const uuid = (s) =>
  typeof s === "string" &&
  s.length === 36 &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    s,
  );
export const safeName = (s) =>
  typeof s === "string" &&
  s.length <= 214 &&
  !/[\r\n]/.test(s) &&
  /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(s);
export const streams = ["combined", "stderr"];
export function verify(b) {
  const keys = (x, n) =>
    x &&
    typeof x === "object" &&
    !Array.isArray(x) &&
    Object.keys(x).length === n.length &&
    n.every((k) => Object.hasOwn(x, k));
  if (
    !keys(b, ["version", "run", "operation", "limited", "packages"]) ||
    b.version !== 1 ||
    !uuid(b.run) ||
    b.operation !== "test" ||
    typeof b.limited !== "boolean" ||
    !Array.isArray(b.packages) ||
    b.packages.length > maxPackages
  )
    throw Error();
  const seen = new Set();
  for (const p of b.packages) {
    if (!keys(p, ["name", ...streams]) || !safeName(p.name) || seen.has(p.name))
      throw Error();
    seen.add(p.name);
    for (const s of streams) {
      const f = p[s];
      if (["missing", "unchanged", "unavailable"].includes(f?.state)) {
        if (!keys(f, ["state"])) throw Error();
        continue;
      }
      if (
        !keys(f, ["state", "base64"]) ||
        !["complete", "truncated"].includes(f.state) ||
        typeof f.base64 !== "string" ||
        f.base64.length > 4 * Math.ceil(cap / 3)
      )
        throw Error();
      const bytes = Buffer.from(f.base64, "base64");
      if (
        bytes.toString("base64") !== f.base64 ||
        bytes.length > cap ||
        (f.state === "truncated" && bytes.length !== cap)
      )
        throw Error();
    }
  }
  return b;
}
