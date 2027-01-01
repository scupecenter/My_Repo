#!/usr/bin/env bash
# ARC-05 migrate-both-ways: fresh install and upgrade must end in the same schema.
#
#   (a) fresh:   empty database + every current migration in the official
#                ARC-05 two-phase order (lib-migrate.sh / CI fresh gate:
#                legacy byte order, then timestamp folders), then grants.
#   (b) upgrade: empty database + every PREVIOUS-release migration, then only
#                the current migrations the previous release did not have
#                (what lib-migrate.sh applies on an existing customer), then grants.
# Both paths must finish with 0 errors, an empty normalised
# `pg_dump --schema-only` diff, and equal md5 over (table, row count) for
# every public table (the catalogue/seed contents a migration leaves behind).
# Any difference fails and prints the diff. No migration is added or changed
# by this script; it only applies the folders it is pointed at.
#
# Cluster isolation (ARC-05, #4658): roles are cluster-global, and the
# migration history mutates them mid-replay (8853 renames pmis_* roles to
# sham_* and recreates the pmis_* names as NOLOGIN aliases with memberships;
# 9403 sweeps ownership/privileges between them). Replaying both paths on
# ONE cluster therefore starts the upgrade replay from the post-8853 role
# state the fresh replay just created, a state no real previous-release
# customer ever had when those migrations first ran. Each path must start
# from a virgin cluster, exactly like two customers: the fresh path on
# PGHOST/PGPORT, the upgrade path on UPGRADE_PGHOST/UPGRADE_PGPORT.
#
# Deterministic replay (ARC-05, #4658): isolation alone did not close the
# catalogue gap. With isolated clusters and an identical 1240-migration
# list in identical order on both paths, one exact-head run still diverged
# by exactly 2 TPL-MASTER versions (fresh template_versions 401 /
# audit_log 731 vs upgrade 399 / 729, Master reason 150 vs 148), the next
# exact-head run converged 401/401 with no code change, and a local replay
# of this script converged 401/401 (catalogue md5 469203a5... on both).
# Identical input with an intermittent count means a seed hash input was
# ordered by a tie the planner, parallel workers, JIT or autoanalyze
# timing could break either way mid-replay. Migration
# 202701011230_arc05_tpl_hash_deterministic removes the ties from the tpl
# hash chain itself; this script additionally pins the replay sessions of
# BOTH paths to identical deterministic planner settings (no parallel
# gather, no JIT) so no historical tie can flip between the two replays,
# and the CI workflow starts both throwaway clusters with autovacuum=off
# so autoanalyze timing cannot change a plan mid-replay either. The
# comparison itself is unchanged and exact; no count is normalised and no
# difference is allowlisted.
#
# Required: PGHOST/PGPORT/PGUSER/PGPASSWORD for a throwaway PostgreSQL 16
# with pgvector available, and PREVIOUS_MIGRATIONS_DIR (the previous
# release's prisma/migrations folder). Optional: UPGRADE_PGHOST/
# UPGRADE_PGPORT for the second throwaway cluster (same PGUSER/PGPASSWORD;
# defaults to the fresh cluster, which reintroduces the shared-role
# divergence above and is only for manual runs), MIGRATIONS_DIR,
# GRANTS_SQL, FRESH_DB, UPGRADE_DB.
set -euo pipefail
# Deterministic replay sessions (see header): identical planner settings on
# both paths, inherited by every psql/pg_dump below and by lib-migrate.sh.
export PGOPTIONS="${PGOPTIONS:+$PGOPTIONS }-c max_parallel_workers_per_gather=0 -c jit=off"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
MIGRATIONS_DIR=${MIGRATIONS_DIR:-$ROOT/pmis/apps/api/prisma/migrations}
GRANTS_SQL=${GRANTS_SQL:-$ROOT/pmis/db/sql/app_grants.sql}
FRESH_DB=${FRESH_DB:-mig_both_fresh}
UPGRADE_DB=${UPGRADE_DB:-mig_both_upgrade}
FRESH_PGHOST=${PGHOST:-127.0.0.1}
FRESH_PGPORT=${PGPORT:-5432}
UPGRADE_PGHOST=${UPGRADE_PGHOST:-$FRESH_PGHOST}
UPGRADE_PGPORT=${UPGRADE_PGPORT:-$FRESH_PGPORT}
[[ -n ${PREVIOUS_MIGRATIONS_DIR:-} && -d $PREVIOUS_MIGRATIONS_DIR ]] || {
  echo "PREVIOUS_MIGRATIONS_DIR must name the previous release migrations folder" >&2; exit 2; }
[[ -d $MIGRATIONS_DIR ]] || { echo "no migrations at $MIGRATIONS_DIR" >&2; exit 2; }
CURRENT_MIGRATIONS_DIR=$MIGRATIONS_DIR
for db in "$FRESH_DB" "$UPGRADE_DB"; do
  [[ $db =~ ^[A-Za-z0-9_]+$ ]] || { echo "unsafe database name: $db" >&2; exit 2; }
done
for port in "$FRESH_PGPORT" "$UPGRADE_PGPORT"; do
  [[ $port =~ ^[0-9]+$ ]] || { echo "unsafe port: $port" >&2; exit 2; }
done
if [[ $UPGRADE_PGHOST == "$FRESH_PGHOST" && $UPGRADE_PGPORT == "$FRESH_PGPORT" ]]; then
  echo "::warning::migrate-both-ways: fresh and upgrade share one cluster ($FRESH_PGHOST:$FRESH_PGPORT); cluster-global role state leaks from the fresh replay into the upgrade replay (see header). Set UPGRADE_PGHOST/UPGRADE_PGPORT to a second throwaway cluster for the ARC-05 proof." >&2
else
  echo "migrate-both-ways: fresh cluster $FRESH_PGHOST:$FRESH_PGPORT, upgrade cluster $UPGRADE_PGHOST:$UPGRADE_PGPORT (isolated)"
fi

# Current cluster for every psql/pg_dump below; use_fresh/use_upgrade switch
# it so no statement can silently land on the other path's cluster.
CUR_PGHOST=$FRESH_PGHOST
CUR_PGPORT=$FRESH_PGPORT
use_fresh() { CUR_PGHOST=$FRESH_PGHOST; CUR_PGPORT=$FRESH_PGPORT; }
use_upgrade() { CUR_PGHOST=$UPGRADE_PGHOST; CUR_PGPORT=$UPGRADE_PGPORT; }
psql_admin() { psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -v ON_ERROR_STOP=1 -qAt -d postgres "$@"; }
# CORE-01/CORE-03: one migration engine only. Both paths run the real
# installer library (two-phase order, ARC-04 sweep, checksum verification),
# never a copied loop that can drift from production installs.
psql_su() { psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -v ON_ERROR_STOP=1 -qAt "$@"; }
LEGACY_LAST=0009_identity_writes
. "$ROOT/pmis/tools/install/lib-migrate.sh"
apply_via_lib() { # db migrations-dir
  DB_NAME=$1
  MIGRATIONS_DIR=$2
  sham_apply_migrations
}
apply_grants() {
  [[ -f $GRANTS_SQL ]] || return 0
  psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -v ON_ERROR_STOP=1 -q -1 -d "$1" -f "$GRANTS_SQL" >/dev/null \
    || { echo "::error::app_grants.sql failed on $1" >&2; return 1; }
}
# Phase snapshot (ARC-05 diagnosis, #4658): cluster isolation alone did not
# close the catalogue gap (2027-01-01 exact-head run: isolated clusters,
# identical 1240-migration list/order on both paths, still fresh
# template_versions 401 vs upgrade 399, audit_log 731 vs 729). Print the
# seed counts after every phase so the log names the exact phase where the
# two paths diverge instead of only the final diff. Read-only; the
# comparison below is unchanged and exact.
snapshot() { # label db
  echo "snapshot $1 ($2): $(psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -v ON_ERROR_STOP=1 -qAt -d "$2" -c "SELECT 'template_versions=' || count(*) FROM public.template_versions" -c "SELECT 'audit_log=' || count(*) FROM public.audit_log" -c "SELECT 'audit_field_changes=' || count(*) FROM public.audit_field_changes" -c "SELECT 'tpl_master_current=' || coalesce((SELECT v.version || ':' || left(coalesce(v.field_set_hash, 'null'), 12) FROM public.template_versions v JOIN public.template_definitions d ON d.id = v.template_def_id WHERE d.template_id = 'TPL-MASTER' AND v.is_current), 'none')" | paste -sd' ' -)"
}
# Roles the migrations grant to (same prelude as the CI fresh gate), then a
# virgin database, on the current cluster. Run once per path on its own
# cluster so both replays start from the identical role state.
prelude() { # db
  psql_admin <<'SQL'
SELECT format('CREATE ROLE sham_app LOGIN PASSWORD %L', 'migrate-both-ways-ci')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') \gexec
SELECT 'CREATE ROLE pmis_app NOLOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') \gexec
SQL
  psql_admin -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1"
}

use_fresh
prelude "$FRESH_DB"
echo "fresh: all current migrations on $FRESH_DB"
apply_via_lib "$FRESH_DB" "$CURRENT_MIGRATIONS_DIR"
snapshot fresh-after-migrations "$FRESH_DB"
apply_grants "$FRESH_DB"
snapshot fresh-after-grants "$FRESH_DB"

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
ls "$PREVIOUS_MIGRATIONS_DIR" | grep -E '^[0-9]' | LC_ALL=C sort > "$TMP/previous.txt" || true
[[ -s $TMP/previous.txt ]] || { echo "::error::previous migrations folder is empty or wrongly extracted: $PREVIOUS_MIGRATIONS_DIR" >&2; exit 2; }
while IFS= read -r name; do
  [[ -f $PREVIOUS_MIGRATIONS_DIR/$name/migration.sql ]] || { echo "::error::previous migration $name has no migration.sql" >&2; exit 2; }
done < "$TMP/previous.txt"
echo "upgrade: $(wc -l < "$TMP/previous.txt") previous migrations, then the new ones, on $UPGRADE_DB"
# A previous release whose shipped migration was later corrected through the
# exact checksum allowlist (9649) cannot be replayed verbatim: the corrected
# shipped file is what an upgrade carries. Overlay only exact allowlisted
# corrections from the current tree onto a copy of the previous tree.
cp -a "$PREVIOUS_MIGRATIONS_DIR" "$TMP/previous-overlay"
while IFS= read -r name; do
  cur="$CURRENT_MIGRATIONS_DIR/$name/migration.sql"
  prev="$TMP/previous-overlay/$name/migration.sql"
  [[ -f $cur && -f $prev ]] || continue
  old_sum=$(sha256sum "$prev" | cut -d' ' -f1)
  new_sum=$(sha256sum "$cur" | cut -d' ' -f1)
  [[ $old_sum == "$new_sum" ]] && continue
  if sham_known_comment_fix "$name" "$old_sum" "$new_sum"; then
    cp "$cur" "$prev"
    echo "previous overlay: allowlisted correction $name"
  fi
done < "$TMP/previous.txt"
use_upgrade
prelude "$UPGRADE_DB"
apply_via_lib "$UPGRADE_DB" "$TMP/previous-overlay"
snapshot upgrade-after-previous "$UPGRADE_DB"
# Second run is the real customer upgrade: tracking skips applied names and
# checksum verification stops on any edited applied file outside the exact
# allowlist in migration-checksums.sh.
apply_via_lib "$UPGRADE_DB" "$CURRENT_MIGRATIONS_DIR"
snapshot upgrade-after-current "$UPGRADE_DB"
apply_grants "$UPGRADE_DB"
snapshot upgrade-after-grants "$UPGRADE_DB"

normalise() { # db -> normalised schema-only dump on stdout
  pg_dump -h "$CUR_PGHOST" -p "$CUR_PGPORT" --schema-only --no-owner --no-privileges -d "$1" \
    | grep -vE '^--|^\\(un)?restrict|^SET |^SELECT pg_catalog\.set_config|^$' \
    | LC_ALL=C sort
}
use_fresh
normalise "$FRESH_DB" > "$TMP/fresh.schema"
use_upgrade
normalise "$UPGRADE_DB" > "$TMP/upgrade.schema"
catalogue_md5() {
  psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -v ON_ERROR_STOP=1 -qAt -d "$1" <<'SQL' | md5sum | cut -d' ' -f1
SELECT format('SELECT %L, count(*) FROM public.%I;', tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
SQL
}
prosrc_md5() {
  psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -v ON_ERROR_STOP=1 -qAt -d "$1" -c "SELECT md5(string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')=' || md5(p.prosrc), E'\n' ORDER BY p.proname, pg_get_function_identity_arguments(p.oid))) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'"
}
use_fresh
fresh_prosrc=$(prosrc_md5 "$FRESH_DB")
fresh_md5=$(catalogue_md5 "$FRESH_DB")
use_upgrade
upgrade_prosrc=$(prosrc_md5 "$UPGRADE_DB")
upgrade_md5=$(catalogue_md5 "$UPGRADE_DB")
echo "prosrc md5: fresh=$fresh_prosrc upgrade=$upgrade_prosrc"
echo "catalogue md5: fresh=$fresh_md5 upgrade=$upgrade_md5"
fail=0
if ! diff -u "$TMP/fresh.schema" "$TMP/upgrade.schema" > "$TMP/schema.diff"; then
  echo "::error::schema diff between fresh and upgrade (first 200 lines):" >&2
  head -200 "$TMP/schema.diff" >&2
  fail=1
fi
if [[ $fresh_md5 != "$upgrade_md5" ]]; then
  echo "::error::catalogue md5 differs; per-table row-count diff (fresh vs upgrade):" >&2
  catalogue_counts() {
    psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -v ON_ERROR_STOP=1 -qAt -d "$1" <<'SQL'
SELECT format('SELECT %L, count(*) FROM public.%I;', tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
SQL
  }
  use_fresh
  catalogue_counts "$FRESH_DB" > "$TMP/fresh.counts"
  use_upgrade
  catalogue_counts "$UPGRADE_DB" > "$TMP/upgrade.counts"
  diff -u "$TMP/fresh.counts" "$TMP/upgrade.counts" >&2 || true
  diag_counts() { # db
    echo "--- $1 audit_log tail / template_versions tail" >&2
    psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -qAt -d "$1" -c "SELECT action, entity_type, count(*) FROM public.audit_log GROUP BY 1,2 ORDER BY 1,2" > "$TMP/$1.audit" || true
    psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -qAt -d "$1" -c "SELECT v.reason, count(*) FROM public.template_versions v GROUP BY 1 ORDER BY 1" > "$TMP/$1.tpl" || true
  }
  use_fresh
  diag_counts "$FRESH_DB"
  use_upgrade
  diag_counts "$UPGRADE_DB"
  diff -u "$TMP/$FRESH_DB.audit" "$TMP/$UPGRADE_DB.audit" >&2 || true
  diff -u "$TMP/$FRESH_DB.tpl" "$TMP/$UPGRADE_DB.tpl" >&2 || true
  # Which template issued the extra versions, with which hash, and does the
  # hash recomputed at the end still differ (final-state divergence) or did
  # it flip-flop mid-replay and revert (extra issuance, same end state)?
  diag_versions() { # db
    psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -qAt -d "$1" -c "SELECT d.template_id, v.version, coalesce(v.reason, ''), left(coalesce(v.field_set_hash, 'null'), 12), v.is_current FROM public.template_versions v JOIN public.template_definitions d ON d.id = v.template_def_id ORDER BY d.template_id, v.version" > "$TMP/$1.versions" || true
    echo "--- $1 recomputed tpl_master_hash: $(psql -h "$CUR_PGHOST" -p "$CUR_PGPORT" -qAt -d "$1" -c "SELECT left(public.tpl_master_hash(public.tpl_master_parts()), 12)" 2>/dev/null || echo unavailable)" >&2
  }
  use_fresh
  diag_versions "$FRESH_DB"
  use_upgrade
  diag_versions "$UPGRADE_DB"
  diff -u "$TMP/$FRESH_DB.versions" "$TMP/$UPGRADE_DB.versions" >&2 || true
  fail=1
fi
[[ $fresh_prosrc == "$upgrade_prosrc" ]] || { echo "::error::md5(prosrc) differs between fresh and upgrade" >&2; fail=1; }
[[ $fail -eq 0 ]] && echo "migrate-both-ways: ok (0 errors, empty schema diff, catalogue and prosrc md5 equal)"
exit "$fail"
