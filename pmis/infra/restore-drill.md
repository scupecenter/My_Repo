# Restore drill record

The procedure is in `infra/RUNBOOK.md`, section 6. Run it every quarter, on a scratch directory and a scratch database, never on the live
store. Add one entry per drill, newest first. No secret goes in this file: no key, no password, no connection string.

## Entry template

- Date and operator:
- Server and scratch location:
- Snapshot id (`restic snapshots --tag files`) and its date:
- Restore: duration (minutes), files restored, bytes:
- Database restored from the dump of (date), scratch database name:
- `storage-cli.js verify` result: `{"checked": N, "bad": N}`, and the plain legacy files that were not yet encrypted:
- Time to a working download (minutes), checked through the API in the scratch environment:
- Result: pass / fail. If fail, the incident reference and the owner informed (name and date):

## Database (pgBackRest, RUNBOOK section 8.7)

Entry template:

- Date and operator:
- Server and scratch location (scratch directory, scratch port, never 5432):
- Target time used for the point-in-time restore, and the backup label (`pgbackrest info`):
- Restore: duration (minutes) from `db-restore.sh` ("done in N s"), RTO check (4 hours in working hours):
- Verification SQL result (row counts of the key tables, latest audit row):
- pg_dump copy: date of the dump restored, scratch database, row counts compared with the restored point-in-time database:
- Keys: the offline copy was read and worked (yes/no; never write the key):
- Result: pass / fail. If fail, the incident reference and the owner informed (name and date):

Entries (newest first): the logical drill below; no server drill yet. The first server drill is due before go-live (RUNBOOK 8.8, checklist). Run and record a logical drill in one step with `infra/backup/restore-drill-record.sh <source-database>` (OPERATOR set); it appends the entry itself, pass or fail.

The automated test on a throw-away cluster (`sudo bash pmis/infra/backup/test-db-backup.sh`) is not a drill: it proves the scripts, not the
owner's repositories and keys. Record it separately if it is run on a server.

## Entries

### 2026-11-27, logical drill on the local demo instance (not a server drill)

Run with `infra/backup/drill-logical.sh` (pg_dump custom format, restore into a scratch database, row counts compared table by table). It proves the
dump and restore path and the data survive the round trip. It does not prove the owner's pgBackRest and restic repositories, the keys, or the RTO on
the production host: those drills are still due before go-live.

- Date and operator: 2026-11-27, build agent
- Server and scratch location: local demo instance, PostgreSQL 16, scratch database `drill_<timestamp>` created and dropped by the script
- Source database: the 1000-site load-test database (229 tables)
- Dump 8.3 MB; dump under 1 s; restore 3 s (2 vCPU box)
- Tables compared (row counts): 229; mismatches: 0
- Result: pass

No server drill has been run yet: that acceptance is physical (owner repositories, keys, RTO on the production host) and is not claimed by the logical drill or its record writer. The first server drill is due within one quarter of the first nightly backup, and before go-live.

No server drill has been run yet. The first server drill is due within one quarter of the first nightly backup, and before go-live.

## ARC-12 KEK recovery (decision 806)

Every drill includes the KEK step: export the encrypted recovery copy once
per key rotation with `node pmis/tools/backup/kek-recovery.mjs export
--key-file <KEK.hex 0600> --key-id <id> --out-dir <dir>
--passphrase-files p1,p2,p3` (Shamir 2-of-3, each share encrypted under its
custodian passphrase, stored separately offline, never in the database).
During the drill, two custodians supply shares and passphrase files:
`KEK_RECOVERY_SHARES="s1.json,s2.json" KEK_RECOVERY_PASSPHRASE_FILES="p1,p2"
sudo bash pmis/tools/install/restore-drill.sh` reconstructs the KEK,
verifies its SHA-256 fingerprint, and checks a sealed-secret envelope in
the restored scratch database. Record in the entry: shares used (indexes
only), fingerprint verified (yes/no), sealed-secret proof result. Never
record a share, passphrase or key in this file.

## Acceptance gate (engines batch 3/3)

Go-live acceptance requires, in this file, one signed server drill entry
(operator, snapshot id, scratch database, verification SQL, RTO result)
and, for the mobile surface, a signed real-device run sheet from
`deviceRunSheetCsv()` (apps/connectmobile/src/device-acceptance.ts)
with every matrix case passed on a real reference device. Until both
exist, restore and device acceptance are outstanding — an automated
script test or an emulator pass never satisfies either gate.

The gate has one checker, run by the operator before go-live (it is not a
CI gate: it must stay red until the signed evidence exists):

    node pmis/tools/checks/check-acceptance-gates.mjs [device-run-sheet.csv]

A signed server drill entry in this file carries all of: a heading under
`## Entries`, `- Signed: <operator name> <YYYY-MM-DD>`, a snapshot id line
(`- Snapshot id: <id>`), a scratch database line
(`- Scratch database: <name>`), an RTO line (`- RTO: <result>`) and
`- Result: pass`. The local demo entry above has none of the signed
markers and never satisfies the gate. The device sheet comes from
`npm --prefix pmis/apps/connectmobile run device-acceptance -- sheet`
and is checked with `... run device-acceptance -- check <sheet.csv>`.
