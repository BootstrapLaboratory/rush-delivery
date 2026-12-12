// Phase 3 experiment only. Runs INSIDE the synthetic failed test branch.
// The two fixture roots and Rush 5.160.0's "test" operation are fixed here.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const streams = ["combined", "stderr"];
const projects = ["control-plane-api", "matrix-worker"];
const cap = 4096; // Per stream, in bytes. An experimental limit, not a public default.
function logPath(dir, project, stream) {
  return path.join(
    dir,
    project + (stream === "combined" ? ".test.log" : ".test.error.log"),
  );
}

// Keep bytes opaque. Read at most limit + 1, even for an oversized source.
// ENOENT is not a zero-length log, and other I/O errors are not ENOENT.
function collect(file, limit) {
  let fd;
  try {
    fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
  } catch (e) {
    if (e.code === "ENOENT") return { state: "missing", bytes: null };
    throw e;
  }
  try {
    assert.ok(fs.fstatSync(fd).isFile());
    const data = Buffer.alloc(limit + 1);
    let used = 0;
    while (used < data.length) {
      const n = fs.readSync(fd, data, used, data.length - used, null);
      if (!n) break;
      used += n;
    }
    return {
      state: used > limit ? "truncated" : "complete",
      bytes: data.subarray(0, Math.min(used, limit)),
    };
  } finally {
    fs.closeSync(fd);
  }
}

function check() {
  assert.equal(Number(process.argv[2]), 1, "expected the pinned Rush failure");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rd-p3-log-controls-"));
  try {
    // Inputs are real, intentionally small synthetic Rush files. Build an
    // independent byte oracle; never load arbitrary project logs here.
    const oracle = new Map();
    for (const project of projects) {
      const dir = path.join("apps", project, "rush-logs");
      const observed = fs
        .readdirSync(dir)
        .filter((n) => n.includes("test") && n.endsWith(".log"))
        .sort();
      assert.deepEqual(
        observed,
        streams
          .map((stream) => path.basename(logPath(dir, project, stream)))
          .sort(),
      );
      for (const stream of streams) {
        const file = logPath(dir, project, stream);
        assert.ok(fs.statSync(file).size < cap);
        const bytes = fs.readFileSync(file);
        assert.ok(bytes.includes("ERR_FIXTURE_" + project));
        assert.equal(
          bytes.includes("OUT_FIXTURE_" + project),
          stream === "combined",
        );
        oracle.set(project + stream, bytes);
      }
    }
    // Work on copies only. "short" uses the real operation output unchanged;
    // boundary cases pad it with private binary data, including non-UTF8.
    const cases = [
      ["short", "short"],
      ["absent", "short"],
      ["short", "absent"],
      ["absent", "absent"],
      [cap + 1, cap - 1],
      [cap, cap + 1],
      [cap + 1, cap + 1],
      ["absent", cap + 1],
      [cap + 1, "absent"],
      [0, cap],
    ];
    for (const [i, modes] of cases.entries()) {
      const dir = path.join(tmp, String(i));
      fs.mkdirSync(dir, { mode: 0o700 });
      for (const project of projects) {
        for (const [j, stream] of streams.entries()) {
          // Keep the other simultaneously failing package intact in every case.
          const mode = project === projects[0] ? modes[j] : "short";
          const src = oracle.get(project + stream),
            file = logPath(dir, project, stream);
          let expected;
          if (mode !== "absent") {
            expected = mode === "short" ? src : Buffer.alloc(mode, 0xfe);
            if (mode !== "short") src.copy(expected);
            fs.writeFileSync(file, expected, { mode: 0o600, flag: "wx" });
          }
          const got = collect(file, cap);
          assert.equal(
            got.state,
            !expected
              ? "missing"
              : expected.length > cap
                ? "truncated"
                : "complete",
          );
          if (!expected) assert.equal(got.bytes, null);
          else assert.ok(got.bytes.equals(expected.subarray(0, cap)));
        }
      }
    }
    // Only the fixed receipt leaves this process. No excerpts or paths.
    console.log("RD_PHASE3_LOG_MATRIX_OK");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
try {
  check();
} catch {
  console.error("Synthetic Rush log control failed");
  process.exitCode = 125; // No success receipt: the outer harness rejects this control.
}
