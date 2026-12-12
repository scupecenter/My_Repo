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
