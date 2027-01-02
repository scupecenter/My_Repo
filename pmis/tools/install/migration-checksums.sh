#!/usr/bin/env bash
# Migration checksums (<tracking schema>.sham_migration_checksums).
#
# When the installer applies a migration it records the SHA-256 of that migration's SQL next to the name record
# (<tracking schema>.migrations). The tracking schema is sham_admin when it exists, else pmis_admin (a database
# that still has it); sham_track_schema resolves it the same way install-ubuntu.sh's track_schema does. On later runs every recorded migration is re-hashed and compared:
#   - a recorded migration without a stored checksum gets one once, on the first run (trust on first use, logged);
#   - a stored checksum that differs from the shipped file stops the install with a clear message, before anything
#     else changes - except the exact applied-file corrections allowlisted in sham_known_comment_fix below:
#     an applied database holding the old checksum is re-recorded to the shipped checksum (logged, source
#     're-record-comment-fix') instead of stopping. Verify-only mode writes nothing and reports the pending
#     re-record with exit 2, like a missing checksum.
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

# sham_known_comment_fix NAME STORED SHIPPED: the only accepted checksum changes. Each triple is one applied
# migration whose shipped file is an exact, reviewed correction of the applied file: comment-only header
# corrections, the three comment edits recorded for CORE-18, and the 9649 EXECUTE grant that lets a fresh
# install pass the dictionary sync. The match is exact on name, stored checksum and shipped checksum, in
# either direction for the Wave 0 corrections: any other difference still stops the install.
sham_known_comment_fix() {
  case "$1:$2:$3" in
    0116_f2_ball_in_court:62ecfa4e62c141fc2e5092ec53c6e21949574957b37f9f390632191424d34e75:eb71b86fa361d8ec6a3fde14f4c2beb31012421beb0a3075c72abacbdb9e40f7) return 0 ;;
    0254_column_defaults:17caa97e76935875de1d71bae2cae3362e942a4db45f311bdc6ff956fe4965e8:9b7462dd30ef58fd16ce5e424626781d0f83d4db990543cf91330a1516ada6cd) return 0 ;;
    0260_goals_targets:40302262efecc47c2d5fd8dacfb150eb3ccb8efa26d90ce84e1dd9f403540b60:50d64c73b3cd094035ac0823fd78c1a8b7ea00412bce90de21b9a4a2188f8526) return 0 ;;
    0592_custom_registers:156873d1c645b6052924cd0dec59ad0e0e65c9593ee554d09d7970fb4e3709cb:7f9c804e958dfc5738ec7c803db7ad020ef6bab6b88f71b8978bac7de4687c33) return 0 ;;
    0849_settings_hardcoded:d2fe18fb299aa9aecaffc9fb24a4012493060395f57dc3baa2fbcbb6aef9fc5e:e398b644421556a6e216a46beaf47ca8e38c15c726719a457930a4a94d8b756c) return 0 ;;
    0850_my_day_strip:e33030c04de52b3432d20d073a88073f768b3d65ab1d85c2f81500d083043cf9:ab0191428c7f3aff940b581951626d3206cdb959c2adb7ba49337712ba1f9439) return 0 ;;
    0851_gate_log_demand:1319c3dbbcbc3dd73eaf7a6516df17badfe9041f753df23bdeda7723eec3146f:21c584d38bd84b530ec7bf88b11657e9ce4eb9411746484818a2dedb8b3986cd) return 0 ;;
    5066_chat_webhook:b80ca96b77a6a2435c828c27e214366c57077fc7f6a0aed2c7f42ffcfbdfd9e4:a65f15de4bd2883a5d77feaced6d283ae5715ceb76e743962f3fb37a0d6a48a4) return 0 ;;
    0901_email_in:bf12c8e2aeb4267573df08df51d08d50fd2c12e07260e7acd1ecef8a8a1900d6:b9425f32d5ea4e114a4ccb2250b9ee8d3af70918a5e121995a5dccbb47067ae0) return 0 ;;
    1852_installer_unlock:422e799e17b674d46f86e73e94baf80e7c55d034980bde8390edd90154412f4d:2ade7cc3b3baa9f91fa58782c594c43dad872e3ee71a0d1cd8b2f7b50a1bcd7a) return 0 ;;
    9649_pmo_reports:b5769ec46074d1489ed1114d61e9e0b2df3251571ac254689f775f2ba15ea476:6d988cb6f1de138431109fd4a56136f941bd2cd1159c2741c73601fd6e10733d) return 0 ;;
    9649_pmo_reports:6d988cb6f1de138431109fd4a56136f941bd2cd1159c2741c73601fd6e10733d:b5769ec46074d1489ed1114d61e9e0b2df3251571ac254689f775f2ba15ea476) return 0 ;;
    12085_plc_activation_relations_rollup:439b17e862e797e2655181d946bc03402a7d5ef529c20e00c303e640b43c233c:2c25823dc025cf35365a8a8f626119b7e2f8cb635175b280bdc575df610aa542) return 0 ;;
    12085_plc_activation_relations_rollup:2c25823dc025cf35365a8a8f626119b7e2f8cb635175b280bdc575df610aa542:439b17e862e797e2655181d946bc03402a7d5ef529c20e00c303e640b43c233c) return 0 ;;
    12711_governance_roles_seed:4eacf2c71b3a35d4c902f3c41eadbe74c164ba1180966ec72e78caf4df9df086:53fb8386ac77143932aa38b39befd3d3ce25190435a95c8ff35454c8b7803974) return 0 ;;
    12711_governance_roles_seed:53fb8386ac77143932aa38b39befd3d3ce25190435a95c8ff35454c8b7803974:4eacf2c71b3a35d4c902f3c41eadbe74c164ba1180966ec72e78caf4df9df086) return 0 ;;
    99950_project_board_steering:b95c85351b9cce420eb795ad1ff65f4e3e6701c54b022d33a0cd841dc8f0d8b1:0a4b128e4c04ee406c6a4e0f5bac9fa0556b09f516e4c9244efbc7db7ee98986) return 0 ;;
    99950_project_board_steering:0a4b128e4c04ee406c6a4e0f5bac9fa0556b09f516e4c9244efbc7db7ee98986:b95c85351b9cce420eb795ad1ff65f4e3e6701c54b022d33a0cd841dc8f0d8b1) return 0 ;;
    202612312100_run02_ci_gates:30240acb2aa39ecb063198db2edd5bbf1b5883678ce7ae81ab6f6d1bf74f9187:996dd9bf33c9021822433b1f24cda0edf8dc8eda02b4d59f6bd46579d4d9c283) return 0 ;;
    202612312100_run02_ci_gates:996dd9bf33c9021822433b1f24cda0edf8dc8eda02b4d59f6bd46579d4d9c283:30240acb2aa39ecb063198db2edd5bbf1b5883678ce7ae81ab6f6d1bf74f9187) return 0 ;;
    202701021300_integration_execution_auditor:bd0d9fafec8e7ff4eee40e662f7327a3bdf11fc9aa892f638fdc8cad099304d8:c246f91a05dd90ebf332451e6e730b0a7929ef987a785685385093963cdfa5ac) return 0 ;;
    202701021300_integration_execution_auditor:c246f91a05dd90ebf332451e6e730b0a7929ef987a785685385093963cdfa5ac:bd0d9fafec8e7ff4eee40e662f7327a3bdf11fc9aa892f638fdc8cad099304d8) return 0 ;;
    202701021300_integration_execution_auditor:bd0d9fafec8e7ff4eee40e662f7327a3bdf11fc9aa892f638fdc8cad099304d8:3720de6aa1d82862dd4e20df2cca00878f7403102b7c77b4b1df5eabfa546aab) return 0 ;;
    202701021300_integration_execution_auditor:3720de6aa1d82862dd4e20df2cca00878f7403102b7c77b4b1df5eabfa546aab:bd0d9fafec8e7ff4eee40e662f7327a3bdf11fc9aa892f638fdc8cad099304d8) return 0 ;;
    202701021300_integration_execution_auditor:c246f91a05dd90ebf332451e6e730b0a7929ef987a785685385093963cdfa5ac:3720de6aa1d82862dd4e20df2cca00878f7403102b7c77b4b1df5eabfa546aab) return 0 ;;
    202701021300_integration_execution_auditor:3720de6aa1d82862dd4e20df2cca00878f7403102b7c77b4b1df5eabfa546aab:c246f91a05dd90ebf332451e6e730b0a7929ef987a785685385093963cdfa5ac) return 0 ;;
    *) return 1 ;;
  esac
}

# sham_rerecord NAME SHA256: replace a stored checksum with the shipped one (allowlisted comment fix only).
sham_rerecord() {
  psql_su -d "$DB_NAME" -c "UPDATE $(sham_track_schema).sham_migration_checksums SET sha256 = '$2', source = 're-record-comment-fix', recorded_at = now() WHERE name = $(sql_lit "$1")"
}

# sham_verify: compare every recorded migration with its shipped file. SHAM_BACKFILL=1 (the installer's mode)
# stores a missing checksum once and logs it; SHAM_BACKFILL=0 (verify-only) only reports it. A migration whose
# file is no longer shipped cannot be re-hashed and is skipped. Dies on the first mismatch after listing all of them.
sham_verify() {
  local backfill=${SHAM_BACKFILL:-1} n f stored sum bad=0 missing=0 backfilled=0 rerecorded=0 track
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
    elif [[ $stored != "$sum" ]] && sham_known_comment_fix "$n" "$stored" "$sum"; then
      if (( backfill )); then
        sham_rerecord "$n" "$sum"
        echo "   checksum re-recorded for an exact allowlisted applied-file correction: $n"
        rerecorded=$((rerecorded + 1))
      else
        echo "   known applied-file correction pending re-record: $n (the next install run re-records it)"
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
    (( rerecorded == 0 )) || echo "   $rerecorded applied migration(s) re-recorded for a comment-only header correction."
  else
    (( missing == 0 )) || return 2
  fi
}
