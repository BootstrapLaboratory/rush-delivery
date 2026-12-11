import type { Container, Directory } from "@dagger.io/dagger";
import type { RushExecutionIdentity } from "../model/rush-toolchain.ts";

// Only Debian system utilities, before importing source. In particular do not
// search /usr/local/bin: that is the destination of project tool downloads.
const prepareAccount = `
set -eu
fail() { printf '%s\n' "Rush run_as: $1" >&2; exit 1; }
uid=$1 gid=$2
[ "$(id -u)" = 0 ] || fail 'base does not support privileged setup'
[ "$(realpath /home)" = /home ] && [ "$(stat -c %u /home)" = 0 ] &&
  [ -z "$(find /home -maxdepth 0 -perm /022 -print)" ] || fail 'unsafe home parent'
[ ! -e /workspace ] && [ ! -L /workspace ] || fail 'workspace path already exists in base'
entry=$(getent passwd "$uid") || { [ "$?" = 2 ] || fail 'account lookup failed'; entry=''; }
if [ -n "$entry" ]; then
  name=$(printf '%s' "$entry" | cut -d: -f1)
  home=$(printf '%s' "$entry" | cut -d: -f6)
  [ "$(id -g "$name")" = "$gid" ] && [ "$(id -G "$name")" = "$gid" ] ||
    fail 'existing account has incompatible group memberships'
  [ "$(getent group "$gid" | cut -d: -f1)" = "$name" ] || fail 'existing group is not personal'
  [ "$home" = "/home/$name" ] && [ "$(realpath "$home")" = "$home" ] &&
    [ -d "$home" ] && [ "$(stat -c %u:%g "$home")" = "$uid:$gid" ] ||
    fail 'existing account has an incompatible home'
  chmod 0700 "$home"
else
  name="rd-rush-$uid"
  home="/home/$name"
  if getent passwd "$name" >/dev/null || getent group "$name" >/dev/null ||
     getent group "$gid" >/dev/null || [ -e "$home" ] || [ -L "$home" ]; then
    fail 'requested account, group or home conflicts with base'
  fi
  groupadd --gid "$gid" "$name"
  useradd --no-log-init --no-create-home --no-user-group --uid "$uid" --gid "$gid" \
    --home-dir "$home" --shell /bin/bash "$name"
  install -d -m 0700 -o "$uid" -g "$gid" "$home"
fi
# A sudo policy can grant rights directly, even without the sudo group.
if [ -x /usr/bin/sudo ] && /usr/bin/sudo -n -l -U "$name" >/dev/null 2>&1; then
  fail 'execution account has sudo privileges'
fi
install -d -m 0755 -o "$uid" -g "$gid" /workspace
printf '%s' "$home"
`;

export async function prepareUnprivilegedWorkspace(
  bootstrap: Container,
  repo: Directory,
  identity: RushExecutionIdentity,
  installedTools: readonly string[],
): Promise<Container> {
  const uid = String(identity.uid);
  const gid = String(identity.gid);
  const owner = `${uid}:${gid}`;
  const account = bootstrap
    .withWorkdir("/")
    .withExec(
      [
        "/usr/bin/env",
        "-i",
        "PATH=/usr/sbin:/usr/bin:/sbin:/bin",
        "/bin/sh",
        "-c",
        prepareAccount,
        "rush-account",
        uid,
        gid,
      ],
      { expand: false },
    );
  const home = await account.stdout();
  if (!/^\/home\/[a-z_][a-z0-9_-]*$/u.test(home)) {
    throw new Error("Rush run_as: unsupported execution home.");
  }
  const workspace = account
    .withUser(owner)
    .withEnvVariable("HOME", home)
    .withDirectory("/workspace", repo, { owner })
    .withWorkdir("/workspace");
  // Verify the effective configuration of this engine/base, including login
  // shell behavior, without evaluating any checkout-controlled startup files.
  return workspace
    .withWorkdir("/")
    .withExec(
      [
        "/usr/bin/env",
        "-u",
        "BASH_ENV",
        "-u",
        "ENV",
        "/bin/bash",
        "-lc",
        `set -eu
       [ "$(/usr/bin/id -u):$(/usr/bin/id -g)" = "$1:$2" ] &&
       [ "$(/usr/bin/id -G)" = "$2" ] &&
       [ "$HOME" = "$3" ] && [ -w "$HOME" ] && [ -w /workspace ] &&
       [ -w /tmp ] && [ ! -w /etc/passwd ] ||
         { echo 'Rush run_as: incompatible process identity or workspace permissions' >&2; exit 1; }
       shift 3
       for protected in /etc /usr /usr/bin /usr/sbin /usr/local /usr/local/bin "$@"; do
         [ ! -w "$protected" ] || { echo 'Rush run_as: writable system tool or directory' >&2; exit 1; }
       done`,
        "rush-preflight",
        uid,
        gid,
        home,
        ...installedTools,
      ],
      { expand: false },
    )
    .withWorkdir("/workspace");
}
