"""Invoke the beta CLI with literal argv; never evaluate input as host shell."""
import hashlib
import os
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path


def report_failure(log, phase, status):
    # Print only framework-defined labels and aggregate counts, never console
    # output from project subprocesses, scanner reports or raw Dagger argv.
    markers = {
        b"Dagger metadata contract validation failed:": "metadata validation failed",
        b"OCI application image preparation failed:": "OCI image preparation failed",
        b"OCI application image finalization failed:": "OCI image finalization failed",
        b"Private Grype evidence: retained": "private Grype evidence retained",
        b"Private Grype evidence: unavailable": "private Grype evidence unavailable",
    }
    labels = set()
    tally = re.compile(rb"critical=\d{1,9} high=\d{1,9} medium=\d{1,9} low=\d{1,9} negligible=\d{1,9} unknown=\d{1,9}(?!\d)")
    log.seek(0)
    for line in log:
        labels.update(label for marker, label in markers.items() if marker in line)
        if match := tally.search(line):
            labels.add(match[0].decode())
    print(f"Dagger {phase} failed (exit {status}).", file=sys.stderr)
    for label in sorted(labels):
        print(label, file=sys.stderr)


def main():
    env = os.environ
    phase = sys.argv[1]
    if phase not in ("selection", "delivery"):
        raise ValueError("invalid Action phase")
    root = Path(env["RD_INPUT_DIR"])
    flags = shlex.split(env["RD_FLAGS"])
    cmd = ["dagger", *flags, "-W", env["RD_WORKSPACE"], "-m", env["RD_MODULE"]]
    if env["RD_VERB"] == "shell":
        cmd.append(str(root / ("dagger-selection" if phase == "selection" else "dagger-shell")))
    elif env["RD_VERB"] == "call":
        data = (root / (phase + ".argv")).read_bytes()
        if not data.endswith(b"\0"):
            raise ValueError("incomplete Action arguments")
        cmd.extend(["call", *(os.fsdecode(arg) for arg in data[:-1].split(b"\0"))])
        cmd.extend(shlex.split(env.get("RD_EXTRA", "")))
        if phase == "delivery" and env.get("RD_IPC"):
            cmd.append("--scan-evidence-socket=" + env["RD_IPC"] + "/sink.sock")
    else:
        raise ValueError("invalid Action invocation")
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as log:
        result = subprocess.run(cmd, cwd=env["RD_WORKDIR"], stdout=out, stderr=log)
        if result.returncode:
            report_failure(log, phase, result.returncode)
            return 1
        out.seek(0)
        stdout = out.read()
        log.seek(0)
        trace = b""
        for line in log:
            match = re.search(rb"https://dagger\.cloud/[A-Za-z0-9._/-]+/traces/[A-Za-z0-9]+", line)
            if match:
                trace = match[0]
                break
    delim = hashlib.sha256(stdout).hexdigest().encode()
    with open(env["GITHUB_OUTPUT"], "ab") as f:
        f.write(b"output<<" + delim + b"\n" + stdout + b"\n" + delim + b"\ntraceURL=" + trace + b"\n")
    if phase == "delivery":
        summary = "Rush Delivery: Dagger completed successfully.\n"
        if trace:
            summary += "Trace: " + trace.decode() + "\n"
        if env.get("RD_SUMMARY_PATH"):
            Path(env["RD_SUMMARY_PATH"]).write_text(summary)
        if env.get("RD_SUMMARY") == "true":
            with open(env["GITHUB_STEP_SUMMARY"], "a") as f:
                f.write(summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
