"""Synthetic, explicitly granted Docker API conformance test; no runner socket discovery."""

import io
import ipaddress
import os
from pathlib import Path
import re
import signal
import sys
import tarfile
import tempfile
import time
import uuid

import docker
from docker.types import LogConfig


TAG = "alpine:3.16.3"
# Reviewed linux/amd64 image, including stores that report the platform
# manifest's digest rather than the parent index in RepoDigests.
DIGESTS = {
    "sha256:b95359c2505145f16c6aa384f9cc74eeff78eb36d308ca4fd902eeeb0a0b161b",
    "sha256:3d426b0bfc361d6e8303f51459f17782b219dece42a1c7fe463b6014b189c86d",
}
LABEL = "rush-delivery.phase3.transport"
STAGE = "prerequisites"


def require(value):
    if not value:
        raise ValueError("fixture assertion")


def stage(name, seconds=18):
    global STAGE
    STAGE = name
    signal.setitimer(signal.ITIMER_REAL, seconds)


class StageDeadline(Exception):
    """Deliberately not an OSError: do not let an HTTP adapter retry it."""


def expire(_signal, _frame):
    raise StageDeadline()


def command(container, script):
    # These assertions require only an actual exit code. The customer's
    # ordinary attached Docker SDK exec path is a separate, mandatory check.
    prefix = STAGE
    api = container.client.api
    stage(prefix + "-create")
    exec_id = api.exec_create(container.id, ["sh", "-ec", script], tty=False)["Id"]
    stage(prefix + "-start")
    api.exec_start(exec_id, detach=True)
    stage(prefix + "-exit")
    while True:
        result = api.exec_inspect(exec_id)
        if result.get("Running") is False:
            require(type(result.get("ExitCode")) is int and result["ExitCode"] == 0)
            return
        time.sleep(0.05)


def stop_and_kill(helper, workload):
    stage("workload-kill")
    workload.kill()
    stage("workload-wait")
    require(workload.wait(timeout=12)["StatusCode"] == 137)
    stage("helper-stop")
    helper.stop(timeout=2)
    helper.reload()
    require(not helper.attrs["State"]["Running"] and type(helper.attrs["State"]["ExitCode"]) is int)


def archive_roundtrip(helper, workload):
    name = "sdk-probe.bin"
    payload = b"rd fixture\x00\xff\n"
    with tempfile.TemporaryDirectory() as scratch:
        local = Path(scratch) / name
        local.write_bytes(payload)
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w") as tar:
            data = local.read_bytes()
            member = tarfile.TarInfo(name)
            member.size, member.uid, member.gid, member.mode = len(data), 65532, 65532, 0o644
            tar.addfile(member, io.BytesIO(data))
        stage("archive-upload")
        require(helper.put_archive("/work", buf.getvalue()))
        # A distinct object reads the shared workspace. Never extract paths
        # supplied by the daemon into the verifier's filesystem.
        stage("archive-download")
        stream, _ = workload.get_archive("/work/" + name, chunk_size=4096)
        received = io.BytesIO()
        try:
            for block in stream:
                require(received.tell() + len(block) <= 64 * 1024)
                received.write(block)
        finally:
            stream.close()
        received.seek(0)
        with tarfile.open(fileobj=received, mode="r:*") as tar:
            members = tar.getmembers()
            require(len(members) == 1 and members[0].isfile())
            require(members[0].name.lstrip("./") == name and members[0].size == len(payload))
            require(tar.extractfile(members[0]).read() == local.read_bytes())


class FixtureFailure(Exception):
    """Deliberate failure with this run's labelled resources allocated."""


class FixtureCancellation(Exception):
    """Cooperative termination; no claim about SIGKILL or host loss."""


def safe_reason(exc):
    if isinstance(exc, StageDeadline):
        return "deadline"
    if isinstance(exc, docker.errors.APIError):
        status = exc.status_code
        return "api-" + str(status) if type(status) is int and 100 <= status <= 599 else "api"
    if isinstance(exc, ValueError):
        return "assertion"
    if isinstance(exc, (FixtureFailure, FixtureCancellation)):
        return "control"
    return "operation"


def main(mode):
    endpoint = os.environ.get("DOCKER_HOST", "")
    nonce = os.environ.get("RD_SOCKET_NONCE", "")
    require(endpoint.startswith("unix:///") and re.fullmatch(r"[a-fA-F0-9-]{32,64}", nonce))
    require(os.getuid() != 0 and os.getgid() != 0)
    # Each invocation uses unique resource names even when a test is retried.
    prefix = "rd-p3-" + uuid.uuid4().hex
    labels = {LABEL: nonce, "rush-delivery.phase3.instance": prefix}
    filtered = {"label": [k + "=" + v for k, v in labels.items()]}
    owned = []
    stage("python-client")
    client = docker.from_env(environment={"DOCKER_HOST": endpoint}, timeout=15)
    try:
        stage("api-ping")
        require(client.ping())
        stage("local-image-identity")
        tagged = client.images.get(TAG)
        require(tagged.attrs["Os"] == "linux" and tagged.attrs["Architecture"] == "amd64")
        refs = [r for r in tagged.attrs.get("RepoDigests") or []
                if r.split("@")[0] in ("alpine", "library/alpine", "docker.io/library/alpine")
                and r.partition("@")[2] in DIGESTS]
        require(refs)
        require(all(client.images.get(ref).id == tagged.id for ref in refs))
        stage("tmpfs-volume-create")
        vol = client.volumes.create(name=prefix + "-ws", driver="local", labels=labels,
                                    driver_opts={"device": "tmpfs", "type": "tmpfs",
                                                 "o": "size=1048576,mode=1777"})
        owned.append(("volume", vol))
        vol.reload()
        require(all((vol.attrs.get("Labels") or {}).get(k) == v for k, v in labels.items()))
        stage("internal-bridge-create")
        net = client.networks.create(prefix + "-net", driver="bridge", internal=True, labels=labels)
        owned.append(("network", net))
        net.reload()
        require(net.attrs.get("Internal") is True and net.attrs.get("Driver") == "bridge")
        opts = dict(detach=True, user="65532:65532", read_only=True, init=True,
                    cap_drop=["ALL"], security_opt=["no-new-privileges"], labels=labels,
                    mem_limit=64 << 20, memswap_limit=64 << 20, pids_limit=32,
                    cpu_period=100000, cpu_quota=50000,
                    tmpfs={"/tmp": "rw,noexec,nosuid,nodev,size=1048576,mode=1777"},
                    volumes={vol.name: {"bind": "/work", "mode": "rw"}})
        stage("helper-create-start")
        # create (not run): never ask the SDK to pull a missing image.
        helper = client.containers.create(refs[0], ["sh", "-ec",
            "echo fixture-out; echo fixture-err >&2; exec sleep 180"],
            name=prefix + "-helper", network_mode="none",
            log_config=LogConfig(type="json-file", config={"max-size": "1m"}), **opts)
        owned.append(("container", helper))
        stage("helper-start")
        helper.start()
        if mode == "client-exec":
            stage("client-high-level-exec")
            rc, output = helper.exec_run(["sh", "-c", "echo safe-test"])
            require(type(rc) is int and rc == 0 and output == b"safe-test\n")
            return
        stage("workload-create-start")
        workload = client.containers.create(refs[0], ["sleep", "180"], name=prefix + "-work",
                                            network=net.name, log_config=LogConfig(type="none"), **opts)
        owned.append(("container", workload))
        stage("workload-start")
        workload.start()
        stage("state-labels-network")
        require({c.id for c in client.containers.list(filters=filtered)} == {helper.id, workload.id})
        if mode == "fail":
            raise FixtureFailure()
        if mode == "cancel":
            def terminate(_signal, _frame):
                raise FixtureCancellation()
            old_handler = signal.signal(signal.SIGTERM, terminate)
            try:
                os.kill(os.getpid(), signal.SIGTERM)
                raise RuntimeError("expected signal")
            except FixtureCancellation:
                stop_and_kill(helper, workload)
                raise
            finally:
                signal.signal(signal.SIGTERM, old_handler)
        helper.reload()
        workload.reload()
        require(helper.attrs["State"]["Running"] and workload.attrs["State"]["Running"])
        require(helper.attrs["HostConfig"]["NetworkMode"] == "none")
        nw = workload.attrs["NetworkSettings"]
        private_ip = ipaddress.IPv4Address(nw["Networks"][net.name]["IPAddress"])
        require(private_ip.is_private and not private_ip.is_unspecified)
        url = f"http://{private_ip}:3000"
        require(url.endswith(":3000") and not any((nw.get("Ports") or {}).values()))
        require(not workload.attrs["HostConfig"].get("PortBindings"))
        for _ in range(3):
            stage("helper-stdout-logs")
            out = helper.logs(stdout=True, stderr=False, tail=4, follow=False)
            stage("helper-stderr-logs")
            err = helper.logs(stdout=False, stderr=True, tail=4, follow=False)
            if b"fixture-out" in out and b"fixture-err" in err:
                break
            time.sleep(0.1)
        else:
            raise ValueError("fixture logs")
        check_no_engine = """
            test -z "${DOCKER_HOST+x}"
            test ! -e /tmp/rd-test-api.sock
            test ! -e /run/rush-delivery-test-engine.sock
            test ! -S /var/run/docker.sock
            test ! -S /run/podman/podman.sock
        """
        stage("helper-exec-no-socket")
        command(helper, check_no_engine)
        stage("workload-exec-no-socket")
        command(workload, check_no_engine)
        stage("effective-workload-security")
        require(workload.attrs["HostConfig"]["LogConfig"]["Type"] == "none")
        command(workload, """
            test "$(id -u):$(id -g)" = 65532:65532
            test ! -S /var/run/docker.sock && test ! -S /run/podman/podman.sock
            grep -Eq '^CapEff:[[:space:]]+0+$' /proc/self/status
            grep -Eq '^NoNewPrivs:[[:space:]]+1$' /proc/self/status
            grep -Eq '^Seccomp:[[:space:]]+2$' /proc/self/status
            awk '$5=="/" && $6 ~ /^ro(,|$)/ {ok=1} END{exit !ok}' /proc/self/mountinfo
            grep -Eq '^(catatonit|docker-init|podman-init|tini|init)$' /proc/1/comm
        """)
        stage("effective-cgroups")
        command(workload, """
            cd /sys/fs/cgroup
            test "$(cat memory.max)" = 67108864
            test "$(cat memory.swap.max)" = 0
            test "$(cat pids.max)" = 32
            test "$(cat cpu.max)" = '50000 100000'
        """)
        stage("archive-and-sharing")
        archive_roundtrip(helper, workload)
        stage("helper-local-tmpfs")
        command(helper, "echo private >/tmp/helper-only")
        stage("workload-local-tmpfs")
        command(workload, "test ! -e /tmp/helper-only; echo local >/tmp/test-local")
        stage("workspace-quota")
        command(workload, """
            awk '$5=="/work" && $0 ~ / - tmpfs / {ok=1} END{exit !ok}' /proc/self/mountinfo
            awk '$5=="/tmp" && $0 ~ / - tmpfs / {ok=1} END{exit !ok}' /proc/self/mountinfo
            dd if=/dev/zero of=/work/quota bs=1024 count=16 2>/dev/null
            if msg=$(dd if=/dev/zero of=/work/quota bs=1024 count=1100 2>&1); then exit 31; fi
            case "$msg" in *'No space left on device'*) :;; *) exit 32;; esac
        """)
        stop_and_kill(helper, workload)
    finally:
        original_error = sys.exc_info()[1]
        primary_stage = STAGE
        # A separate 50s cleanup allowance; never leave cleanup running with
        # an exhausted test deadline. Re-arm before each SDK call in case an
        # HTTP wrapper consumed an exception raised by the previous alarm.
        cleanup_end = time.monotonic() + 50
        def cleanup_stage(name):
            stage(name, max(0.01, min(15, cleanup_end - time.monotonic())))
        failures = []
        recovery = None
        try:
            cleanup_stage("cleanup-open")
            recovery = docker.from_env(environment={"DOCKER_HOST": endpoint}, timeout=8)
            for kind, collection in (("container", recovery.containers),
                                     ("network", recovery.networks), ("volume", recovery.volumes)):
                # Include known handles if a compatible API races its label
                # index. Check both labels again before touching any object.
                ids = {obj.name if kind == "volume" else obj.id
                       for typ, obj in owned if typ == kind}
                listing = {"filters": filtered}
                if kind == "container":
                    listing["all"] = True
                try:
                    cleanup_stage("cleanup-discover-" + kind)
                    ids.update(obj.name if kind == "volume" else obj.id
                               for obj in collection.list(**listing))
                except Exception as exc:
                    failures.append(STAGE + "-" + safe_reason(exc))
                for resource_id in ids:
                    for attempt in range(3):
                        try:
                            cleanup_stage("cleanup-get-" + kind)
                            obj = collection.get(resource_id)
                            actual = (obj.attrs["Config"] if kind == "container" else obj.attrs).get("Labels") or {}
                            require(all(actual.get(k) == v for k, v in labels.items()))
                            if kind == "container" and obj.attrs["State"]["Running"]:
                                cleanup_stage("cleanup-stop-container")
                                obj.stop(timeout=2)
                            cleanup_stage("cleanup-remove-" + kind)
                            obj.remove(force=True) if kind == "container" else obj.remove()
                            break
                        except docker.errors.NotFound:
                            break
                        except Exception as exc:
                            if (isinstance(exc, docker.errors.APIError) and
                                    exc.status_code in (409, 500) and attempt < 2 and
                                    time.monotonic() < cleanup_end):
                                time.sleep(0.3)
                                continue
                            failures.append(STAGE + "-" + safe_reason(exc))
                            break
                try:
                    cleanup_stage("cleanup-confirm-" + kind)
                    require(not collection.list(**listing))
                except Exception as exc:
                    failures.append(STAGE + "-" + safe_reason(exc))
        except Exception as exc:
            failures.append(STAGE + "-" + safe_reason(exc))
        finally:
            try:
                cleanup_stage("cleanup-close")
                if recovery is not None:
                    recovery.close()
                client.close()
            except Exception as exc:
                failures.append(STAGE + "-" + safe_reason(exc))
            finally:
                signal.setitimer(signal.ITIMER_REAL, 0)
        if failures:
            if original_error:
                print("RD_PHASE3_OCI_PRIMARY_REFUSED:" + primary_stage + "-" + safe_reason(original_error),
                      file=sys.stderr)
            stage(failures[0])
            raise RuntimeError("cleanup not confirmed")
        if original_error:
            stage(primary_stage)
            signal.setitimer(signal.ITIMER_REAL, 0)


if __name__ == "__main__":
    signal.signal(signal.SIGALRM, expire)
    try:
        main("pass")
        for mode, expected in (("fail", FixtureFailure), ("cancel", FixtureCancellation)):
            try:
                main(mode)
            except expected:
                pass
            else:
                raise RuntimeError("negative control did not activate")
        print("RD_PHASE3_OCI_COMPONENTS_OK", flush=True)
        main("client-exec")
    except Exception as exc:
        print("RD_PHASE3_OCI_REFUSED:" + STAGE + "-" + safe_reason(exc), file=sys.stderr)
        sys.exit(1)
    print("RD_PHASE3_OCI_SDK_OK")
