#!/usr/bin/env bash
# Migration checksums (<tracking schema>.sham_migration_checksums).
#
# When the installer applies a migration it records the SHA-256 of that migration's SQL next to the name record
# (<tracking schema>.migrations). The tracking schema is sham_admin when it exists, else pmis_admin (a database
# that still has it); sham_track_schema resolves it the same way install-ubuntu.sh's track_schema does. On later runs every recorded migration is re-hashed and compared:
#   - a recorded migration without a stored checksum gets one once, on the first run (trust on first use, logged);
#   - a stored checksum that differs from the shipped file stops the install with a clear message, before anything
#     else changes.
# This file is sourced by install-ubuntu.sh and by verify-migration-checksums.sh (the verify-only command);
# tools/install/test-migration-checksums.sh exercises it against a fixture. It needs DB_NAME, DB_PORT and
# MIGRATIONS_DIR set; psql_su, sql_lit and die come from the caller when they exist.

declare -F psql_su >/dev/null || psql_su() { sudo -u postgres env PGOPTIONS="-c client_min_messages=warning" psql -p "$DB_PORT" -v ON_ERROR_STOP=1 -qAt "$@"; }
declare -F sql_lit >/dev/null || sql_lit() { local v=${1//\'/\'\'}; printf "'%s'" "$v"; }
declare -F die >/dev/null || die() { printf 'xx %s\n' "$*" >&2; exit 1; }

sham_sha() { sha256sum "$1" | cut -d' ' -f1; }

# The tracking schema is sham_admin when it exists, else pmis_admin (a database that still has it) - the same
# rule install-ubuntu.sh's track_schema uses. Resolved at call time: the schema in use may differ after a migration runs.
sham_track_schema() {
  if [[ $(psql_su -d "$DB_NAME" -c "SELECT to_regclass('sham_admin.migrations') IS NOT NULL") == t ]]; then echo sham_admin; else echo pmis_admin; fi
}

sham_ensure_table() {
  psql_su -d "$DB_NAME" -c "CREATE TABLE IF NOT EXISTS $(sham_track_schema).sham_migration_checksums (name text PRIMARY KEY, sha256 char(64) NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(), source text NOT NULL DEFAULT 'apply')"
}

# sham_record NAME FILE SOURCE: store the checksum of FILE for NAME (idempotent; an existing row wins).
sham_record() {
  local n=$1 f=$2 src=$3 sum
  sum=$(sham_sha "$f")
  psql_su -d "$DB_NAME" -c "INSERT INTO $(sham_track_schema).sham_migration_checksums (name, sha256, source) VALUES ($(sql_lit "$n"), '$sum', $(sql_lit "$src")) ON CONFLICT (name) DO NOTHING"
}

# sham_verify: compare every recorded migration with its shipped file. SHAM_BACKFILL=1 (the installer's mode)
# stores a missing checksum once and logs it; SHAM_BACKFILL=0 (verify-only) only reports it. A migration whose
# file is no longer shipped cannot be re-hashed and is skipped. Dies on the first mismatch after listing all of them.
sham_verify() {
  local backfill=${SHAM_BACKFILL:-1} n f stored sum bad=0 missing=0 backfilled=0 track
  track=$(sham_track_schema)
  while IFS= read -r n; do
    [[ -n $n ]] || continue
    f="$MIGRATIONS_DIR/$n/migration.sql"
    [[ -f $f ]] || continue
    stored=$(psql_su -d "$DB_NAME" -c "SELECT sha256 FROM $track.sham_migration_checksums WHERE name = $(sql_lit "$n")")
    sum=$(sham_sha "$f")
    if [[ -z $stored ]]; then
      if (( backfill )); then
        sham_record "$n" "$f" first-run
        echo "   checksum recorded on first run (trust on first use): $n"
        backfilled=$((backfilled + 1))
      else
        echo "   no stored checksum yet: $n (the next install run records it)"
        missing=$((missing + 1))
      fi
    elif [[ $stored != "$sum" ]]; then
      bad=$((bad + 1))
      echo "xx migration $n was applied from a different file than the one shipped:" >&2
      echo "   stored SHA-256:  $stored" >&2
      echo "   shipped SHA-256: $sum" >&2
    fi
  done < <(psql_su -d "$DB_NAME" -c "SELECT name FROM $track.migrations ORDER BY name")
  (( bad == 0 )) || die "$bad applied migration(s) differ from the shipped file (listed above). The database and the code disagree; nothing was changed. Investigate the difference before running again."
  if (( backfill )); then
    (( backfilled == 0 )) || echo "   $backfilled applied migration(s) recorded on first run."
  else
    (( missing == 0 )) || return 2
  fi
}
