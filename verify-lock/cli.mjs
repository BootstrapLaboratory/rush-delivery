import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  blob,
  checkout,
  digest,
  engine,
  git,
  readLock,
  receipt,
  Refusal,
  requireThat,
  runtime,
  scope,
  shaPattern,
  tagSnapshot,
} from "./lock.mjs";

const actionDir = path.dirname(fileURLToPath(import.meta.url));
const remoteModule =
  /^github\.com\/BootstrapLaboratory\/rush-delivery@[0-9a-f]{40}$/;
const fromEnv = (name) => process.env[name] || "";
let repairKind = "managed";
function githubRepository(url) {
  requireThat(
    /^https:\/\/github\.com\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.git$/.test(url),
    "use a credential-free GitHub HTTPS repository URL",
  );
  return url;
}
function execute(command, args, options) {
  try {
    return execFileSync(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
  } catch {
    throw new Refusal(
      "Dagger " +
        (args.includes("-c") && !args.includes("version")
          ? "preparation"
          : "runtime check") +
        " failed",
    );
  }
}
function isolatedRuntime(temp) {
  for (const key of [
    "DAGGER_SESSION_PORT",
    "DAGGER_SESSION_TOKEN",
    "_EXPERIMENTAL_DAGGER_RUNNER_HOST",
    "DOCKER_CONTEXT",
  ]) {
    requireThat(
      !Object.hasOwn(process.env, key),
      "unset inherited Dagger sessions and Docker context overrides",
    );
  }
  const dockerHost = fromEnv("DOCKER_HOST") || "unix:///var/run/docker.sock";
  if (!fromEnv("DOCKER_HOST")) {
    // Docker can also select a context via its on-disk config. The real
    // Action inherits that config; the isolated handshake deliberately does not.
    const dockerEnv = Object.fromEntries(
      ["PATH", "HOME", "DOCKER_CONFIG", "XDG_CONFIG_HOME"]
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    );
    const active = execute("docker", ["context", "show"], { env: dockerEnv })
      .toString()
      .trim();
    requireThat(
      active === "default",
      "set DOCKER_HOST explicitly for a non-default Docker context",
    );
    const defaultHost = execute(
      "docker",
      [
        "context",
        "inspect",
        "default",
        "--format",
        '{{ (index .Endpoints "docker").Host }}',
      ],
      { env: dockerEnv },
    )
      .toString()
      .trim();
    requireThat(
      defaultHost === dockerHost,
      "set DOCKER_HOST explicitly for a nonstandard Docker socket",
    );
  }
  requireThat(
    /^unix:\/\/\/[^\s\x00-\x1f]+$/.test(dockerHost),
    "protected qualification requires a local Docker Unix transport",
  );
  const endpoint = fromEnv("DAGGER_ENGINE");
  requireThat(
    /^container\+docker:\/\/rd-beta32-[a-zA-Z0-9-]+$/.test(endpoint) &&
      fromEnv("DAGGER_LEAVE_OLD_ENGINE") === "true",
    "supply the job-owned rd-beta32-* candidate engine and DAGGER_LEAVE_OLD_ENGINE=true",
  );
  const home = path.join(temp, "home");
  fs.mkdirSync(home);
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    DAGGER_NO_NAG: "1",
    DAGGER_ENGINE: endpoint,
    DAGGER_LEAVE_OLD_ENGINE: "true",
  };
  // Only the CLI talks to the runner transport. No socket is a module input.
  env.DOCKER_HOST = dockerHost;
  const run = (args) =>
    execute("dagger", args, { cwd: home, env, maxBuffer: 8 << 20 }).toString();
  requireThat(
    run(["version"])
      .split("\n")
      .some((s) => s.trim().split(/\s+/).join(" ") === "version: " + runtime) &&
      run(["-M", "--silent", "-c", "version"]).trim() === engine,
    "CLI/engine mismatch",
  );
  return run;
}
function fetchObjects(temp, source, sha, local, withTags = true) {
  const obj = path.join(temp, "objects");
  fs.mkdirSync(obj);
  git(obj, ["init", "-q", "--template="]);
  // No checkout, remote config, credential helper, runner Git config or token
  // in argv. Preparation needs the same tags as Rush's Git-source checkout;
  // just reading one lock needs neither history nor tags.
  const auth = {};
  if (!local && !withTags) auth.GIT_ALLOW_PROTOCOL = "https:http:git";
  if (!local && fromEnv("RD_LOCK_SOURCE_TOKEN")) {
    requireThat(
      source.startsWith("https://") && source === currentRepository(),
      "source token cannot be sent to a different repository",
    );
    auth.GIT_ASKPASS = path.join(actionDir, "source-askpass.sh");
    auth.RD_LOCK_SOURCE_TOKEN = process.env.RD_LOCK_SOURCE_TOKEN;
  }
  try {
    git(
      obj,
      [
        "-c",
        "http.followRedirects=false",
        "-c",
        "credential.helper=",
        "fetch",
        "--no-auto-maintenance",
        ...(withTags ? ["--tags"] : ["--no-tags", "--depth=1"]),
        "--no-recurse-submodules",
        "--no-write-fetch-head",
        "--",
        source,
        sha + ":refs/heads/selected",
      ],
      auth,
    );
    git(obj, ["symbolic-ref", "HEAD", "refs/heads/selected"]);
    requireThat(
      git(obj, ["rev-parse", "HEAD^{commit}"]).toString().trim() === sha,
      "wrong commit",
    );
  } catch {
    throw new Refusal("cannot retrieve the selected immutable source");
  }
  return obj;
}
function verifyPath(run, ws, objects, s) {
  // Only generated private paths and narrowly validated identifiers enter this
  // Dagger script. Import pristine Git objects, never the caller's .git/config.
  const targets = JSON.stringify([s.target]);
  const command =
    s.kind === "package-only"
      ? `build-and-package-oci-artifacts --repo=$repo --git-sha=${s.sha} --targets-json='${targets}' --dry-run=true --application-image-provider=off | file .dagger/runtime/package-manifest.json | contents`
      : `local-source --repo=$repo | workflow --git-sha=${s.sha} --event-name=workflow_call --force-targets-json='${targets}' --release-targets-json='[]' --dry-run=true --application-image-provider=off --rush-cache-provider=off --toolchain-image-provider=off`;
  const script = `repo=$(host | directory ${objects} | as-git | commit ${s.sha} | tree --depth=-1 --discard-git-dir=false --include-tags=true)\n${command}`;
  const output = run(["-W", ws, "-m", s.module, "--silent", "-c", script]);
  let r;
  try {
    r = JSON.parse(output);
  } catch {
    /* fail closed */
  }
  if (s.kind === "package-only") {
    const artifact = r?.artifacts?.[s.target];
    requireThat(
      r?.schema_version === "rush-delivery-package-manifest/v2" &&
        JSON.stringify(Object.keys(r.artifacts ?? {})) === targets &&
        artifact?.kind === "oci_image" &&
        artifact.status === "planned" &&
        artifact.source_revision === s.sha &&
        !("digest" in artifact),
      "unexpected package-only handoff",
    );
    return;
  }
  requireThat(
    r?.dryRun === true &&
      r.environment === s.environment &&
      JSON.stringify(r.plan?.selectedTargets) === JSON.stringify([s.target]) &&
      r.results?.length === 1 &&
      r.results[0].target === s.target &&
      r.results[0].status === "success",
    "preparation did not return the selected successful dry run",
  );
}
function initResult(repo, before, after) {
  if (before?.equals(after)) return;
  const dest = path.join(repo, "dagger.lock");
  requireThat(
    readLock(repo, true)?.equals(before ?? Buffer.alloc(0)) ?? !before,
    "local lock changed during initialization",
  );
  if (!before) {
    fs.writeFileSync(dest, after, { flag: "wx", mode: 0o644 });
    return;
  }
  // Install only a validated result, replacing a directory entry, not following a link.
  const staging = fs.mkdtempSync(path.join(repo, ".rd-lock-init-"));
  try {
    fs.writeFileSync(path.join(staging, "new"), after, {
      flag: "wx",
      mode: 0o644,
    });
    fs.renameSync(path.join(staging, "new"), dest);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
function currentRepository() {
  return (
    (fromEnv("GITHUB_SERVER_URL") || "https://github.com") +
    "/" +
    fromEnv("GITHUB_REPOSITORY") +
    ".git"
  );
}
function actionInputs() {
  return {
    sha: fromEnv("RD_SHA") || fromEnv("GITHUB_SHA"),
    target: fromEnv("RD_TARGET"),
    kind: fromEnv("RD_KIND") || "managed",
    module: fromEnv("RD_MODULE"),
    repository: fromEnv("RD_REPOSITORY") || currentRepository(),
  };
}
function protectedSelection() {
  const i = actionInputs();
  let targets;
  try {
    targets = JSON.parse(fromEnv("RD_TARGETS"));
  } catch {}
  requireThat(
    Array.isArray(targets) &&
      targets.length === 1 &&
      typeof targets[0] === "string" &&
      fromEnv("RD_ENTRY") === "workflow" &&
      fromEnv("RD_EVENT") === "workflow_call" &&
      fromEnv("RD_MODE") === "git" &&
      fromEnv("RD_RELEASE") === "[]" &&
      fromEnv("RD_FLAGS") === "--progress plain" &&
      !fromEnv("RD_EXTRA") &&
      !fromEnv("RD_REPO") &&
      !fromEnv("RD_LOCK_CHECKOUT") &&
      fromEnv("RD_RUNTIME") === runtime &&
      fromEnv("RD_ENVIRONMENT") === "prod" &&
      fromEnv("RD_ARTIFACT") === "deploy-target" &&
      fromEnv("RD_PREFIX") === "deploy/prod" &&
      fromEnv("RD_CACHE") === "off" &&
      fromEnv("RD_TOOLCHAIN") === "off",
    "unsupported protected workflow selection or override",
  );
  return { ...i, kind: "managed", target: targets[0] };
}
// Ordinary delivery takes a private copy, not a receipt. A new consumer may
// have no lock yet. Only proven absence is optional, never a failed fetch.
function ordinaryLock(temp) {
  if (fromEnv("RD_MODE") === "local_copy") {
    requireThat(
      !fromEnv("RD_LOCK_CHECKOUT"),
      "lock-source-checkout is for Git source only",
    );
    const root = fs.realpathSync(fromEnv("RD_LOCAL_ROOT"));
    requireThat(
      !temp.startsWith(root.endsWith("/") ? root : root + "/"),
      "consumer contains the private workspace",
    );
    return readLock(root, true);
  }
  requireThat(fromEnv("RD_MODE") === "git", "unsupported source mode");
  const { sha, repository } = actionInputs();
  requireThat(shaPattern.test(sha), "supply the full consumer commit");
  if (fromEnv("RD_LOCK_CHECKOUT")) {
    const repo = fs.realpathSync(fromEnv("RD_LOCK_CHECKOUT"));
    requireThat(
      git(repo, ["cat-file", "-t", sha]).toString().trim() === "commit",
      "lock source must contain the selected commit",
    );
    return blob(repo, sha, true)?.bytes;
  }
  // Host Git gets only this operation's inputs. No credential helpers, host
  // SSH agent or release environment. The default token is same-origin only.
  const url = new URL(repository);
  requireThat(
    ["https:", "http:", "git:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !/[\s\x00-\x1f]/.test(repository),
    "use a credential-free HTTPS, HTTP or Git lock source, or supply lock-source-checkout",
  );
  const objects = fetchObjects(temp, repository, sha, false, false);
  const bytes = blob(objects, sha, true)?.bytes;
  fs.rmSync(objects, { recursive: true });
  return bytes;
}
function retainWorkspace(ws) {
  const bytes = readLock(ws, true);
  if (bytes)
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      "lock-sha256=" + digest(bytes) + "\n",
    );
  fs.appendFileSync(process.env.GITHUB_OUTPUT, "workspace=" + ws + "\n");
}
function main() {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "clean-workspace") {
    const ws = fromEnv("RD_LOCK_WORKSPACE");
    requireThat(
      /^\/tmp\/rd-lock-job-[A-Za-z0-9]{6}\/workspace$/.test(ws) &&
        fs.realpathSync(ws) === ws &&
        fs.statSync(path.dirname(ws)).uid === process.getuid(),
      "unsafe cleanup path",
    );
    fs.rmSync(path.dirname(ws), { recursive: true });
    return;
  }
  requireThat(
    [
      "init-lock",
      "verify-lock",
      "action-verify",
      "action-seed",
      "action-workspace",
    ].includes(mode),
    "unknown command",
  );
  const action = mode.startsWith("action-");
  requireThat(!action || !rest.length, "unexpected Action arguments");
  if (mode === "action-workspace") {
    const temp = fs.mkdtempSync("/tmp/rd-lock-job-");
    try {
      const ws = path.join(temp, "workspace");
      fs.mkdirSync(ws);
      git(ws, ["init", "-q", "--template="]);
      const bytes = ordinaryLock(temp);
      if (bytes)
        fs.writeFileSync(path.join(ws, "dagger.lock"), bytes, {
          flag: "wx",
          mode: 0o600,
        });
      retainWorkspace(ws);
    } catch (error) {
      fs.rmSync(temp, { recursive: true, force: true });
      throw error;
    }
    return;
  }
  const args = action
    ? mode === "action-seed"
      ? protectedSelection()
      : actionInputs()
    : parseArgs({
        args: rest,
        options: Object.fromEntries(
          ["module", "target", "sha", "checkout", "repository", "kind"].map(
            (k) => [k, { type: "string" }],
          ),
        ),
      }).values;
  const local = args.checkout && path.resolve(args.checkout);
  requireThat(
    Boolean(local) !== Boolean(args.repository) &&
      (mode !== "init-lock" || local),
    "choose one checkout or repository; initialization requires checkout",
  );
  const sha =
    args.sha || (local && git(local, ["rev-parse", "HEAD"]).toString().trim());
  requireThat(
    shaPattern.test(sha) &&
      typeof args.target === "string" &&
      args.target &&
      typeof args.module === "string",
    "supply full source SHA, target and module",
  );
  requireThat(
    remoteModule.test(args.module) ||
      (local &&
        path.isAbsolute(args.module) &&
        fs.existsSync(path.join(args.module, "dagger-module.toml"))),
    "supply the Rush Delivery module pinned by full commit (local diagnostics also accept an absolute module)",
  );
  const source = local || githubRepository(args.repository);
  const s = scope({
    sha,
    module: args.module,
    target: args.target,
    repository: source,
    kind: args.kind,
  });
  repairKind = s.kind;
  if (local) {
    for (const root of [
      local,
      ...(path.isAbsolute(s.module) ? [s.module] : []),
    ]) {
      requireThat(
        !["/", "/tmp"].includes(fs.realpathSync(root)),
        "source or module contains the private workspace parent",
      );
    }
  }
  const temp = fs.mkdtempSync("/tmp/rd-lock-job-");
  let retained = false;
  try {
    const ws = path.join(temp, "workspace");
    fs.mkdirSync(ws);
    git(ws, ["init", "-q", "--template="]);
    const objects = fetchObjects(temp, source, sha, local);
    const before = local
      ? checkout(local, sha, mode === "init-lock")
      : blob(objects, sha).bytes;
    if (before)
      fs.writeFileSync(path.join(ws, "dagger.lock"), before, {
        flag: "wx",
        mode: 0o600,
      });
    if (mode === "action-seed") {
      requireThat(
        fromEnv("RD_RECEIPT") === receipt(s, before, tagSnapshot(objects)),
        "missing or mismatched verify-lock receipt",
      );
      isolatedRuntime(temp);
      fs.rmSync(objects, { recursive: true });
      retainWorkspace(ws);
      retained = true;
      return;
    }
    verifyPath(isolatedRuntime(temp), ws, objects, s);
    // A fully digest-pinned preparation need not create any file. Still
    // establish a reviewable beta.32 v2 baseline for subsequent CI runs.
    const after =
      readLock(ws, mode === "init-lock" && !before) ??
      Buffer.from('[["version","2"]]\n');
    if (mode === "init-lock") {
      initResult(local, before, after);
      return;
    }
    if (!after.equals(before)) {
      // Controlled classification for the negative hosted control. Never
      // emit a receipt, private report, ref name or lock bytes on refusal.
      if (mode === "action-verify")
        fs.appendFileSync(process.env.GITHUB_OUTPUT, "refusal=lock-drift\n");
      throw new Refusal("dagger.lock changed after successful preparation");
    }
    const proof = receipt(s, before, tagSnapshot(objects));
    if (action)
      fs.appendFileSync(process.env.GITHUB_OUTPUT, "receipt=" + proof + "\n");
    else console.log(proof);
  } finally {
    if (!retained) fs.rmSync(temp, { recursive: true, force: true });
  }
}
try {
  main();
} catch (err) {
  console.error(
    "verify-lock refused: " +
      (err instanceof Refusal ? err.message : "input or execution error") +
      '. For lock changes run: node "$RD/verify-lock/cli.mjs" init-lock --checkout . --kind ' +
      repairKind +
      ' --module "$MODULE" --target "$TARGET"; review and commit dagger.lock, then retry the new SHA.',
  );
  process.exitCode = 1;
}
