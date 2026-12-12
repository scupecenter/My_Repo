#!/usr/bin/env bash
# Regression check: every loop of the installer that walks the migration folders must take every numeric folder (0001 ... 1403 and later), in numeric order,
# and nothing else. A glob that only matches a leading 0 silently skips the 1000+ folders. Run: tools/install/test-migration-glob.sh
# The glob of each loop is read from install-ubuntu.sh and the libraries it sources (lib-migrate.sh) and run against a throw-away fixture directory; nothing is installed or applied.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
script="$here/install-ubuntu.sh"
libs=$(ls "$here"/lib-*.sh 2>/dev/null || true)
fx=$(mktemp -d); trap 'rm -rf "$fx"' EXIT
for n in 0001_init 0009_identity_writes 0999_last_three 1000_first_four 1073_mid 1220_later 9999_top; do mkdir "$fx/$n"; done
: > "$fx/migration_lock.toml"; mkdir "$fx/notes"
expected="0001_init 0009_identity_writes 0999_last_three 1000_first_four 1073_mid 1220_later 9999_top"
mapfile -t globs < <(grep -hoE 'for d in "\$MIGRATIONS_DIR"/[^;]+; do' "$script" $libs | sed -E 's#^for d in "\$MIGRATIONS_DIR"/##; s#; do$##')
(( ${#globs[@]} >= 2 )) || { echo "FAIL: expected the adopt loop and the apply loop in install-ubuntu.sh or its libraries, found ${#globs[@]}" >&2; exit 1; }
for g in "${globs[@]}"; do
  got=$(MIGRATIONS_DIR=$fx; for d in "$MIGRATIONS_DIR"/$g; do [[ -d $d ]] && basename "$d"; done | tr '\n' ' ')
  got=${got% }
  [[ $got == "$expected" ]] || { echo "FAIL: glob '$g' gives: $got" >&2; echo "      expected:   $expected" >&2; exit 1; }
done
echo "ok: ${#globs[@]} migration loop(s) take every numeric folder in order"
