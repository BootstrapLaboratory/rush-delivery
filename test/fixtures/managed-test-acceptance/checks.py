"""Synthetic tests only. Reports stay in the isolated Rush test branch."""
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import sys
import xml.etree.ElementTree as ET
from urllib.parse import urlsplit

HERE = Path(__file__).parent
NAMES = ("CONTROL_PLANE_TEST_DATABASE_URL", "DATABASE_URL",
         "GITLAB_TRACKER_ADAPTER_DATABASE_URL", "GITLAB_REPOSITORY_ADAPTER_DATABASE_URL")
SUITES = ("oci-lifecycle", "oci-attached")
ROOTS = ("control-plane-api", "execution-plane", "tracker", "repository",
         "oci-lifecycle", "oci-attached", "coordinator", "fixture-a", "fixture-b",
         "fixture-c", "fixture-d")
EXPECTED = {*ROOTS, "shared-lib"}
CONTROL = "unselected"

def redis():
    url = urlsplit(os.environ["CONTROL_PLANE_TEST_REDIS_URL"])
    assert url.path == "/15"
    with socket.create_connection((url.hostname, url.port), timeout=5) as conn:
        with conn.makefile("rb") as stream:
            def cmd(*args):
                conn.sendall(("*%d\r\n" % len(args)).encode() + b"".join(
                    ("$%d\r\n%s\r\n" % (len(arg), arg)).encode() for arg in args))
                return stream.readline()
            assert cmd("AUTH", url.password) == b"+OK\r\n"
            assert cmd("SELECT", "15") == b"+OK\r\n"
            assert cmd("SET", "fixture-key", "42") == b"+OK\r\n"
            assert cmd("GET", "fixture-key") == b"$2\r\n"
            assert stream.readline() == b"42\r\n"
            assert cmd("SELECT", "0") == b"+OK\r\n"
            assert cmd("EXISTS", "fixture-key") == b":0\r\n"

def query(index):
    import psycopg
    url = os.environ[NAMES[index]]
    identity = urlsplit(url)
    assert identity.hostname == "pg"
    with psycopg.connect(url, connect_timeout=5, autocommit=True) as db:
        assert db.execute("select current_database(), current_user").fetchone() == (
            identity.path[1:], identity.username)
        assert db.execute("select rolsuper, rolcreatedb from pg_roles where rolname=current_user").fetchone() == (
            False, index == 1)
        db.execute("create table fixture_receipt (n integer)")
        db.execute("insert into fixture_receipt values (42)")
        assert db.execute("select n from fixture_receipt").fetchone() == (42,)
        if index == 1:
            db.execute("create database fixture_transient")
            db.execute("drop database fixture_transient")
    other = urlsplit(os.environ[NAMES[(index + 1) % 4]]).path[1:]
    try:
        with psycopg.connect(url, dbname=other, connect_timeout=5):
            raise AssertionError("incorrect database grant")
    except psycopg.OperationalError as exc:
        assert "permission denied for database" in str(exc)
    if index == 0:
        redis()

def test_engine():
    import docker
    import pytest
    import managed_test_oci_probe as oci
    mode = os.environ["RD_FIXTURE_SUITE"]
    with_client = None
    try:
        with_client = docker.from_env(timeout=2)
        assert with_client.ping()
    except (docker.errors.DockerException, OSError):
        pytest.skip("fixture engine unavailable")
    finally:
        if with_client is not None:
            with_client.close()
    signal.signal(signal.SIGALRM, oci.expire)
    if mode == SUITES[0]:
        oci.main("pass")
        for stage, expected in (("fail", oci.FixtureFailure), ("cancel", oci.FixtureCancellation)):
            with pytest.raises(expected):
                oci.main(stage)
    elif mode == SUITES[1]:
        oci.main("client-exec")
    else:
        raise AssertionError("unexpected OCI suite")

def report(file, expected):
    # A single expected pytest testcase, including exactly one passing test.
    # An empty/missing/renamed/deselected suite or skipped testcase is not proof.
    assert file.is_file() and not file.is_symlink() and file.stat().st_size <= 65536
    root = ET.parse(file).getroot()
    suites = list(root) if root.tag == "testsuites" else [root]
    assert len(suites) == 1 and suites[0].tag == "testsuite"
    s = suites[0]
    assert s.attrib["name"] == expected
    cases = s.findall("testcase")
    assert len(cases) == 1 and cases[0].attrib["name"] == "test_engine"
    return {k: int(s.attrib[k]) for k in ("tests", "errors", "failures", "skipped")}

def main():
    name = sys.argv[1]
    fault = (HERE / "fault").read_text().strip()
    run = os.environ["RD_TEST_INVOCATION"]
    assert re.fullmatch(r"[a-f0-9-]{36}", run)
    root = HERE / "rd-phase6-private" / run
    root.mkdir(exist_ok=True, parents=True, mode=0o700)
    assert name in EXPECTED or name == CONTROL
    if name in ROOTS[:4]:
        query(ROOTS.index(name))
    if name in SUITES:
        env = dict(os.environ, RD_FIXTURE_SUITE=name, RD_SOCKET_NONCE=(HERE / "label").read_text().strip())
        # Keep the actual socket reachable for framework readiness; only the
        # pytest subprocess gets an unreachable endpoint in this control.
        if fault == "engine-skip":
            env["DOCKER_HOST"] = "unix:///run/phase6-unreachable.sock"
        out = root / (name + ".xml")
        assert not out.exists()
        result = subprocess.run([sys.executable, "-m", "pytest", "-q",
            str(HERE / "checks.py")+"::test_engine", "-o", "junit_suite_name="+name,
            "--junitxml="+str(out)], env=env, capture_output=True, timeout=220)
        if result.returncode:
            facts = re.findall(rb"^RD_PHASE3_OCI_[A-Z_]+(?::[a-z0-9-]+)?$", result.stdout + result.stderr, re.M)
            for fact in facts:
                print(fact.decode(), flush=True)
            print("RD_PHASE6_PYTEST_FAILED", flush=True)
        stats = report(out, name)
        if fault == "engine-skip":
            assert (HERE / "fault").is_file()
            assert result.returncode == 0 and stats["skipped"] == 1
            print("RD_PHASE6_SKIP_EXIT_ZERO", flush=True)  # available only in private logs
        assert result.returncode == 0
        if not (fault == "missing-suite" and name == SUITES[1]):
            # Only the full coordinator checks both; producer also refuses a
            # skipped suite when selected by itself.
            if fault != "engine-skip":
                assert stats == {"tests": 1, "errors": 0, "failures": 0, "skipped": 0}
        else:
            out.unlink()
    if name == "coordinator":
        assert {p.name for p in root.iterdir() if p.suffix != ".xml"} == EXPECTED - {"coordinator"}
        for package in EXPECTED - {"coordinator"}:
            assert json.loads((root / package).read_text()) == {"name": package, "run": run}
        for suite in SUITES:
            if not (root / (suite + ".xml")).exists():
                print("RD_PHASE6_MISSING_SUITE", flush=True)
                raise AssertionError("missing mandatory OCI suite")
            if report(root / (suite + ".xml"),suite) != {
                "tests": 1, "errors": 0, "failures": 0, "skipped": 0,
            }:
                print("RD_PHASE6_COORDINATOR_REFUSED_SKIP", flush=True)
                raise AssertionError("mandatory OCI suite not green")
    with (root / name).open("x") as f:
        json.dump({"name": name, "run": run}, f)

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        import traceback
        location = traceback.extract_tb(exc.__traceback__)[-1]
        print("RD_PHASE6_PROJECT_CHECK_REFUSED:" + re.sub(r"[^a-z0-9-]", "-", location.name.lower())+"-"+str(location.lineno),file=sys.stderr)
        sys.exit(1)
