#!/usr/bin/env bash
# Mirror-name rule check: a mirror in pmis/db/sql carries its migration number
# (and name) and is byte-identical to its migration. See pmis/db/README.md.
#
# check-mirrors.sh enforces this for every migration from 1291 up. This check
# covers the files a pull request changes, so an older mirror is brought to
# its migration number when it is touched, without failing a pull request
# for the older mirrors it does not touch:
#
#   - a changed mirror pmis/db/sql/<number>_<name>.sql fails when <number>
#     is not the number of the migration carrying <name>, naming the mirror,
#     the migration and the expected file name;
#   - a changed migration fails when its mirror is missing, carries another
#     number, or differs byte for byte;
#   - a deleted mirror fails when no mirror carrying the migration number
#     remains;
#   - pmis/contracts/openapi.yaml must cite a changed mirror by its current
#     name, and a citation added by the change must name a mirror that
#     exists.
#
# pmis/db/sql/app_grants.sql is not a mirror (deployment grants) and is exempt.
#
# Usage, from the repository root:
#   bash pmis/tools/checks/check-mirror-names.sh --base <ref>
#       Check the files changed between <ref> and HEAD (CI passes HEAD^1,
#       which is main on a pull request merge commit).
#   bash pmis/tools/checks/check-mirror-names.sh <changed-file> [...]
#       Check the named changed files (paths relative to the repository root).
#   --root <dir>  Repository root to check (default: current directory).
set -uo pipefail

root="."
base=""
changed=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --root) root="$2"; shift 2 ;;
    --base) base="$2"; shift 2 ;;
    -h|--help) sed -n '2,32p' "$0"; exit 0 ;;
    *) changed+=("$1"); shift ;;
  esac
done

mirrors_dir="pmis/db/sql"
migrations_dir="pmis/apps/api/prisma/migrations"
openapi="pmis/contracts/openapi.yaml"
fail=0
checked=0
checked_slugs=()
checked_names=()

err() { echo "mirror name check: $1"; fail=1; }

# Sets mig_count, mig_num, mig_name for the migration carrying slug $1.
# Exact name match first; otherwise a unique migration whose name ends or
# starts with the mirror name (older mirrors sometimes shorten it).
find_migration() {
  local slug="$1" dir name mig_slug
  mig_count=0; mig_num=""; mig_name=""
  for dir in "$root/$migrations_dir"/[0-9]*_"$slug"; do
    [ -d "$dir" ] || continue
    name=$(basename "$dir")
    mig_count=$((mig_count + 1)); mig_name="$name"; mig_num=$((10#${name%%_*}))
  done
  [ "$mig_count" -gt 0 ] && return
  for dir in "$root/$migrations_dir"/[0-9]*_*; do
    [ -d "$dir" ] || continue
    name=$(basename "$dir"); mig_slug="${name#*_}"
    case "$mig_slug" in
      *_"$slug"|"$slug"_*)
        mig_count=$((mig_count + 1)); mig_name="$name"; mig_num=$((10#${name%%_*})) ;;
    esac
  done
}

check_mirror() {
  local path="$1" file stem num slug expected
  file=$(basename "$path")
  [ "$file" = "app_grants.sql" ] && return
  stem="${file%.sql}"
  case "$stem" in
    [0-9]*_*) num=$((10#${stem%%_*})); slug="${stem#*_}" ;;
    *) err "$path does not start with its migration number; a mirror is named <migration-number>_<migration-name>.sql"; return ;;
  esac
  find_migration "$slug"
  if [ "$mig_count" -eq 0 ]; then
    err "$path has no migration carrying the name '$slug'; a mirror carries its migration number and name (only app_grants.sql in $mirrors_dir is not a mirror)"
    return
  fi
  if [ "$mig_count" -gt 1 ]; then
    err "$path matches $mig_count migrations carrying the name '$slug'; name the mirror after exactly one migration"
    return
  fi
  expected="${mig_num}_${slug}.sql"
  if [ ! -f "$root/$path" ]; then
    # Deleted in this change: fine only when the mirror under its migration
    # number remains (a rename), never when the mirror simply disappears.
    if [ ! -f "$root/$mirrors_dir/$expected" ]; then
      err "$path was deleted and no mirror remains for migration $mig_name; expected $mirrors_dir/$expected"
    fi
    return
  fi
  checked=$((checked + 1))
  checked_slugs+=("$slug")
  checked_names+=("$expected")
  if [ "$num" -ne "$mig_num" ]; then
    err "$path carries number $num but its migration is $mig_name (number $mig_num); rename it to $mirrors_dir/$expected, content unchanged"
    return
  fi
  if [ -f "$root/$migrations_dir/$mig_name/migration.sql" ] \
     && ! cmp -s "$root/$migrations_dir/$mig_name/migration.sql" "$root/$path"; then
    err "$path differs byte for byte from its migration $migrations_dir/$mig_name/migration.sql; a mirror is byte-identical to its migration"
  fi
}

check_migration() {
  local path="$1" name num slug expected
  name=$(basename "$(dirname "$path")")
  case "$name" in
    [0-9]*_*) num=$((10#${name%%_*})); slug="${name#*_}" ;;
    *) return ;;
  esac
  [ -f "$root/$path" ] || return
  expected="${num}_${slug}.sql"
  checked=$((checked + 1))
  checked_slugs+=("$slug")
  checked_names+=("$expected")
  if [ ! -f "$root/$mirrors_dir/$expected" ]; then
    err "migration $name has no mirror carrying its number; expected $mirrors_dir/$expected, byte-identical to $path"
  elif ! cmp -s "$root/$path" "$root/$mirrors_dir/$expected"; then
    err "$mirrors_dir/$expected differs byte for byte from its migration $path; a mirror is byte-identical to its migration"
  fi
}

added_openapi_lines=""
if [ -n "$base" ]; then
  while IFS= read -r f; do [ -n "$f" ] && changed+=("$f"); done \
    < <(git -C "$root" diff --name-only --no-renames "$base" HEAD)
  added_openapi_lines=$(git -C "$root" diff -U0 --no-renames "$base" HEAD -- "$openapi" \
    | grep '^+' | grep -v '^+++' || true)
fi

if [ "${#changed[@]}" -eq 0 ]; then
  echo "mirror names ok (no changed files)"
  exit 0
fi

for f in "${changed[@]}"; do
  case "$f" in
    "$mirrors_dir"/*.sql) check_mirror "$f" ;;
    "$migrations_dir"/*/migration.sql) check_migration "$f" ;;
  esac
done

# Citations of a changed mirror in openapi.yaml must use its current name,
# so a rename updates every citation in the same change.
if [ -f "$root/$openapi" ] && [ "${#checked_slugs[@]}" -gt 0 ]; then
  for i in "${!checked_slugs[@]}"; do
    while IFS= read -r cited; do
      [ -n "$cited" ] || continue
      if [ "$cited" != "${checked_names[$i]}" ]; then
        err "$openapi cites db/sql/$cited but the mirror is $mirrors_dir/${checked_names[$i]}; update the citation to the current mirror name"
      fi
    done < <(grep -oE "db/sql/[0-9]+_${checked_slugs[$i]}\.sql" "$root/$openapi" \
             | sed 's#^db/sql/##' | sort -u)
  done
fi

# A citation added by this change must name a mirror that exists.
if [ -n "$added_openapi_lines" ]; then
  while IFS= read -r cited; do
    [ -n "$cited" ] || continue
    if [ ! -f "$root/$mirrors_dir/$cited" ]; then
      err "$openapi cites db/sql/$cited, which does not exist in $mirrors_dir"
    fi
  done < <(printf '%s\n' "$added_openapi_lines" \
           | grep -oE 'db/sql/[A-Za-z0-9_-]+\.sql' | sed 's#^db/sql/##' | sort -u)
fi

if [ "$fail" -eq 0 ]; then
  echo "mirror names ok ($checked changed mirror/migration file(s) checked)"
fi
exit "$fail"
