#!/usr/bin/env bash
# lib-permissions.sh — narrower file permissions for a direct code install on the server
# (protection item 3, Ahmed order 2026-12-12). Sourced by install-ubuntu.sh, update.sh and
# install-file-backup.sh; exercised without root by test-permissions.sh.
#
# Policy (fixed, no setting weakens it — الإعداد ثابت ولا يوجد خيار يضعفه):
#   - Installed code is owned by root (the vendor side) and is read+execute only for the
#     service account: directories 750, plain files 640, executables 750, group = the one
#     account that must read it (sham for the API, www-data for the web app). Other local
#     users get nothing. الكود المثبّت ملك root وقراءة وتنفيذ فقط لحساب الخدمة.
#   - Config/secrets: 640 root:<service group> when the service must read them, else 600
#     root:root. ملفات الإعداد والأسرار 640 أو 600 فقط.
#   - Writable by the service account: only its data/log/upload directories (700) and the
#     systemd ReadWritePaths that name them. الكتابة فقط في مجلدات البيانات والسجلات والرفع.
# Every function is idempotent: running the installer/update again re-applies the same
# owners and modes and changes nothing else. إعادة التشغيل آمنة وتعيد تطبيق نفس الصلاحيات.

# sham_perm_guard <dir>: refuse empty, relative, root or symlinked targets.
sham_perm_guard() {
  local dir=$1
  [[ -n $dir && $dir == /* && $dir != / ]] || { echo "permissions: refusing unsafe path '$dir'" >&2; return 1; }
  [[ ! -L $dir ]] || { echo "permissions: refusing symlinked path '$dir'" >&2; return 1; }
}

# sham_harden_dir <dir> <mode> <owner> <group>: create (parents included) and set mode/owner.
sham_harden_dir() {
  local dir=$1 mode=$2 owner=$3 group=$4
  sham_perm_guard "$dir" || return 1
  install -d -m "$mode" -o "$owner" -g "$group" "$dir"
}

# sham_harden_code_tree <dir> <owner> <group>: read+execute only, for owner and group.
# Symlinks are re-owned with chown -h and never followed, so a link inside the tree cannot
# pull an outside file into the sweep. Setuid/setgid bits are stripped by the fixed modes.
sham_harden_code_tree() {
  local dir=$1 owner=$2 group=$3
  sham_perm_guard "$dir" || return 1
  [[ -d $dir ]] || { echo "permissions: '$dir' is not a directory" >&2; return 1; }
  find "$dir" -xdev -exec chown -h "$owner:$group" {} +
  find "$dir" -xdev -type d -exec chmod 750 {} +
  find "$dir" -xdev -type f -perm /111 -exec chmod 750 {} +
  find "$dir" -xdev -type f ! -perm /111 -exec chmod 640 {} +
}

# sham_harden_secret_file <path> <mode> <owner> <group>: no-op when the file is absent
# (optional features), so an update sweep can name every known secret file.
sham_harden_secret_file() {
  local path=$1 mode=$2 owner=$3 group=$4
  [[ -e $path && ! -L $path ]] || return 0
  chown "$owner:$group" "$path"
  chmod "$mode" "$path"
}

# sham_verify_not_writable_by <user> <dir>: fail (printing the first writable path) when
# the named account's permission bits allow writing anywhere inside the tree. Bits are
# checked directly (symlinks excluded: their mode bits are always 777 and meaningless) (owner/group/other against the account and its groups), so the check
# means the same run as root, as the service account, or in the no-root test script.
sham_verify_not_writable_by() {
  local user=$1 dir=$2 found groups
  sham_perm_guard "$dir" || return 1
  groups=$(id -Gn "$user" 2>/dev/null) || { echo "permissions: unknown user '$user'" >&2; return 1; }
  found=$(find "$dir" -xdev ! -type l -printf '%m\t%u\t%g\t%p\n' 2>/dev/null | awk -F'\t' -v user="$user" -v groups=" $groups " '
    { m = $1 + 0; o = int(m / 100) % 10; g = int(m / 10) % 10; t = m % 10
      if (($2 == user && int(o / 2) % 2) || (index(groups, " " $3 " ") && int(g / 2) % 2) || int(t / 2) % 2) { print $4; exit } }')
  if [[ -n $found ]]; then
    echo "permissions: $user can write $found — installed code must be read-only for the service account" >&2
    return 1
  fi
}

# sham_verify_mode <path> <mode> <owner> <group>: exact stat check, for the installer's
# final verification and for check-secrets.sh style drift detection.
sham_verify_mode() {
  local path=$1 mode=$2 owner=$3 group=$4 actual
  actual=$(stat -c '%a %U %G' "$path" 2>/dev/null || echo missing)
  if [[ $actual != "$mode $owner $group" ]]; then
    echo "permissions: $path is '$actual', expected '$mode $owner $group'" >&2
    return 1
  fi
}
