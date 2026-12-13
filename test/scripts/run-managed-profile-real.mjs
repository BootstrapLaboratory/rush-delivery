// No socket discovery. Use only a trusted checkout and an explicitly granted
// Docker API with the fixture's Alpine image already in its local store.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";
import { fixture, managed, root } from "./lib/rush-entrypoint-fixture.mjs";
import { requireCandidateHost } from "./lib/candidate-host.mjs";
requireCandidateHost();
const args = process.argv.slice(2);
assert(
  args.length === 2 &&
    args[0] === "--test-engine-socket" &&
    path.isAbsolute(args[1]) &&
    fs.statSync(args[1]).isSocket(),
);
const f = fixture();
try {
  const dir = path.join(root, "test/fixtures/managed-test-services");
  fs.cpSync(dir, path.join(f.repo, ".dagger/test-services"), {
    recursive: true,
  });
  const file = ".dagger/test-services/rush.yaml",
    spec = parse(fs.readFileSync(path.join(f.repo, file), "utf8"));
  spec.profiles["managed-integration"].when_any_managed_root = [managed];
  f.write(file, stringify(spec));
  const pkgPath = "apps/" + managed + "/package.json",
    pkg = JSON.parse(fs.readFileSync(path.join(f.repo, pkgPath)));
  f.write(
    "apps/" + managed + "/services.cjs",
    `const assert=require("node:assert/strict"),net=require("node:net"),http=require("node:http");
 (async()=>{assert.equal(process.getuid(),1001);
 for(const name of ["CONTROL_PLANE_TEST_DATABASE_URL","DATABASE_URL","GITLAB_TRACKER_ADAPTER_DATABASE_URL","GITLAB_REPOSITORY_ADAPTER_DATABASE_URL"]){
 const u=new URL(process.env[name]);assert.equal(u.hostname,"pg");await new Promise((ok,no)=>{const s=net.connect(+u.port,u.hostname,()=>{s.destroy();ok()});s.on("error",no)});}
 const u=new URL(process.env.CONTROL_PLANE_TEST_REDIS_URL);
 await new Promise((ok,no)=>{const s=net.connect(+u.port,u.hostname,()=>s.write("AUTH "+u.password+"\\r\\nSELECT 15\\r\\nPING\\r\\n"));let buf="";s.on("data",b=>{buf+=b;if(buf.includes("+PONG")){s.destroy();ok();}else if(buf.includes("-ERR")||buf.includes("-NOAUTH")){s.destroy();no(Error());}});s.on("error",no)});
 await new Promise((ok,no)=>http.get({socketPath:process.env.DOCKER_HOST.slice(7),path:"/_ping"},r=>r.statusCode===200?ok():no(Error())).on("error",no));})().catch(()=>process.exit(1));`,
  );
  pkg.scripts.test += " && node services.cjs";
  f.write(pkgPath, JSON.stringify(pkg));
  const sha = f.commit();
  f.call(
    "build-and-package-deploy-targets",
    [
      "--ci-plan-file=" + path.join(f.repo, "ci/oci-plan.json"),
      "--allow-test-services=true",
      "--test-engine-socket=" + args[1],
      "--git-sha=" + sha,
      "--application-image-provider=off",
      "--dry-run=true",
    ],
    "planned",
  );
  const m = JSON.parse(
    fs.readFileSync(
      path.join(f.scratch, "planned/.dagger/runtime/package-manifest.json"),
    ),
  );
  assert.equal(m.artifacts[managed].source_revision, sha);
  assert.equal(m.artifacts[managed].status, "planned");
  console.log(
    "Public managed profile passed: PostgreSQL, authenticated Redis, pinned local OCI image and supplied engine.",
  );
} finally {
  f.cleanup();
}
