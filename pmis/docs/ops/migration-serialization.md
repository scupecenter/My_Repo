# Migration numbers: find collisions and serialize them

Several open changes can carry a migration with the same number and different SQL (each author took the next free number on the day). Only one of them can keep the number. The rest are renumbered before they merge, in a fixed order, so the installer (which runs `migrations/0*/migration.sql` in name order) never meets two files with one number.

## Find them

```
git fetch origin main '+refs/pull/N/head:refs/pr/N'      # for each open change
node pmis/tools/checks/migration-collisions.mjs --base origin/main --refs-file refs.txt --plan
```

`refs.txt` lists one ref per line, lowest change number first. The tool compares git blob ids, so it reads no file contents and takes seconds for a few thousand refs. It prints:

1. `collisions`: numbers carried by more than one change with different SQL, and numbers that are already on the base. A stacked change carries a copy of the SQL of the change below it; the copy has the same blob id and is not a collision.
2. `mirror drift on <base>`: migrations numbered 1291 or higher whose `pmis/db/sql/` mirror is missing or differs (the rule of `tools/checks/check-mirrors.sh`).
3. With `--plan`: the renumber plan.

The tool is report-only. It writes nothing, renames nothing and is not part of CI.

## Serialize

1. Order: the change that was opened first keeps the number (lowest change number). The others move, in change-number order, to the free numbers above the highest number used on the base or by any open change. The plan prints those numbers.
2. Renumber in the change that introduced the file, never in a change stacked on it. A stacked change picks the new number up when it merges its base (the declared base, never main).
3. For each moved migration: rename the directory `NNNN_name` and the mirror `db/sql/NNNN_name.sql`, update the number in the header line that names the mirror and in any comment that cites the number, then `cmp` the migration and its mirror (see "Check before merging a migration" in `deploy-and-migrations.md`).
4. A migration that patches a function in place reads the live text, so its order against the other patches of the same function matters: keep the relative order of the changes that patch the same function.
5. Run the tool again after the renames. The count of collisions for the renamed numbers is 0.

## What it does not do

It does not decide which change merges first, does not touch CI and does not rewrite SQL that refers to another migration by number inside its text; read the header and comments after a rename.

## Applied duplicates found on main (2026-12-16)

The check in #3298 found three numbers already carried twice or three times on main, with different SQL in each folder and byte-identical `db/sql` mirrors: 8040 (`chain_rules_seed`, `worker_registry_complete`), 9669 (`pmo_allocation`, `settings_registry_ai_reader`) and 9943 (`observability_registry_guard`, `report_calendar_registry_guard`, `report_governance_registry_guard`). Prisma applies folders in name order, so the order inside each number was alphabetical, not chosen; the contents touch disjoint tables and settings keys, so nothing overwrote anything else.

This change renumbers only the idempotent members, to free numbers that keep the same lexical position against their dependencies (a number above the highest used one would sort before 9639 and break the registry guards, whose headers require running after `settings_registry` exists). The keepers are the migrations other documents cite by number and, for 9669, the one whose `CREATE TABLE` statements are not idempotent:

| Was | Now | Keeper of the old number |
|---|---|---|
| `8040_chain_rules_seed` | `8041_chain_rules_seed` | `8040_worker_registry_complete` |
| `9669_settings_registry_ai_reader` | `9663_settings_registry_ai_reader` | `9669_pmo_allocation` (9662 was already taken by an open carrier) |
| `9943_report_governance_registry_guard` | `9935_report_governance_registry_guard` | `9943_report_calendar_registry_guard` |
| `9943_observability_registry_guard` | `9944_observability_registry_guard` | `9943_report_calendar_registry_guard` |

Each renamed SQL is guarded (`ON CONFLICT DO NOTHING`, existence and anchor checks), so a database that already applied it under the old name re-runs it as a no-op, apart from one extra audit row from the governance guard. No installation runs before the merge programme completes, so fresh installs simply apply the new names once. After this change every migration number on the tree is unique in both `prisma/migrations` and `db/sql`.
