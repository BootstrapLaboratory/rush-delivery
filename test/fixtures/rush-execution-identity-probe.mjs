import { mkdtemp, rmdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const uid = process.geteuid();
const gid = process.getegid();
const directory = await mkdtemp(join(tmpdir(), "rd-rush-identity-"));
try {
  const { uid: tempUid, gid: tempGid } = await stat(directory);
  if (uid === 0 || gid === 0) {
    throw new Error(
      `RD_RUSH_IDENTITY_DENIED euid=${uid} egid=${gid} temp_uid=${tempUid} temp_gid=${tempGid}`,
    );
  }
  if (tempUid !== uid || tempGid !== gid) {
    throw new Error("RD_RUSH_IDENTITY_TEMP_OWNER_MISMATCH");
  }
  console.log(
    `RD_RUSH_IDENTITY_OK euid=${uid} egid=${gid} temp_uid=${tempUid} temp_gid=${tempGid}`,
  );
} finally {
  await rmdir(directory);
}
