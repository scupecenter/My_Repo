# Database: how migrations work

There are two places where SQL lives, and they are kept the same on purpose.

## 1. `apps/api/prisma/migrations/NNNN_name/migration.sql` (the source that runs)

- This is what a server applies. The installer (`tools/install/install-ubuntu.sh`, also used by `update.sh`) runs each folder in name order, each one in a transaction together with its row in the tracking schema's `migrations` table: `sham_admin.migrations` when that table exists, otherwise `pmis_admin.migrations` (a schema is created only when neither exists, and the lookup repeats for every migration, because a migration may create the newer schema). See `docs/ops/deploy-and-migrations.md`.
- The tests use the same folders: `apps/api/test/global-setup.ts` builds one template database from empty (every migration in order, then `db/sql/app_grants.sql`) and copies it for each suite database. The API job of CI therefore still replays the whole history on an empty database on every pull request, once per run.
- Migrations are additive. A recorded migration is never edited.
- The number is unique across `main` and every open pull request. Check both before you take one.

## 2. `db/sql/` (the readable mirror, and the deployment grants)

- Each migration that carries SQL also has a mirror file here. **From migration 1291 the mirror has the same number and name** as the migration (`1291_dash_role_views` is `db/sql/1291_dash_role_views.sql`), and `tools/checks/check-mirrors.sh` (CI, job `rls-coverage`) checks that it exists and is **byte-identical**. Older mirrors keep their numbers: most are numbered one less than the migration (`0380_invoices_relation` is `db/sql/379_invoices_relation.sql`), 44 have the same number. The mirror is **byte-identical** to the migration. The review checks this with `cmp` (some mirrors also have a test).
- **Mirror-naming rule (2026-12-12): a mirror carries its migration number.** From migration 1291 `check-mirrors.sh` enforces the same number and name for every mirror. An older mirror is brought to its migration number in the change that touches it, one file per PR — content unchanged, still byte-identical to its migration, and a recorded migration is never edited. CI enforces this on the changed files with `tools/checks/check-mirror-names.sh` (job `rls-coverage`): a changed mirror whose number is not its migration number fails, naming the mirror, the migration and the expected file name; a changed migration without its mirror fails; and `contracts/openapi.yaml` must cite a changed mirror by its current name. Mirrors a change does not touch keep their numbers until they are touched. The workflow step that runs this check in CI is recorded in `docs/specs/c5-1-mirror-name-check.md` and is added by a credential with workflow scope; until then the check runs locally as that appendix describes. `db/sql/app_grants.sql` is not a mirror and is exempt.
- The mirror exists so a reviewer or a database engineer can read and run the SQL without the Prisma folder layout.
- `db/sql/app_grants.sql` is not a mirror. It is the deployment step that narrows the application role `sham_app`, and the installer runs it after every migration run.

## Rules for a change

1. New migration folder and its mirror together, identical, numbers as above.
2. A new table: a decision in `data_reset_plan`, grants for `sham_reset_owner`, a row in `docs/ops/data-reset.md`.
3. **Changing an existing SQL function.** Some functions grow over many migrations (for example the Settings catalogue, the data-reset functions). Never copy an old body into `CREATE OR REPLACE`: it silently drops the parts added later. Patch the stored text instead:
   - read it with `pg_get_functiondef('schema.name(args)'::regprocedure)`;
   - change it with `replace()` or `regexp_replace()` on a fixed anchor (a marker line);
   - do it only when the change is not there yet, so running it twice changes nothing;
   - raise an exception when the anchor is not found, so a wrong assumption fails loudly;
   - run the result with `EXECUTE`.
   Example: `0380_invoices_relation`.
4. No change to a permission, a role, a grant or a default value unless that is the stated purpose of the pull request.
5. Test the migration on an empty database (CI does) and, when it rewrites rows, on a copy of real data.

## If a migration fails on a server

Migrations are forward-only: there are no down files, and a recorded
migration is never edited. Recovery is by class, not by reversal:

1. **A migration fails while applying.** Each migration, its tracking row
   and its checksum commit in one transaction, so a failure leaves the
   database exactly at the previous migration — nothing half-applied to
   undo. Fix the cause (the installer prints the failing migration and the
   PostgreSQL error) and re-run the installer; recorded migrations are
   skipped. A lock wait is bounded (the installer sets a 60s
   `lock_timeout` inside each migration transaction), so a busy table
   fails the run for a retry instead of queueing writers behind an index
   build without limit.
2. **A migration applied but is wrong.** Ship a new forward-fix migration
   with the next reserved number; never edit or delete the applied one
   (customer checksums would refuse it). This is the only reversal path
   for additive changes, and it is how every historical repair here was
   done.
3. **A destructive migration** (DROP TABLE/COLUMN, a narrowing type change,
   a bulk rewrite): before it ships, its pull request states the backup
   taken before the update (`tools/install/pre-update-backup.sh`), the
   restore path (`tools/install/rollback.sh`, drilled by
   `restore-drill.sh`), and why a forward fix cannot recover the data.
   Destructive migrations run in a maintenance window, not unattended.
4. **Index builds on large tables** run inside the migration transaction
   (CREATE INDEX CONCURRENTLY cannot), so they hold a share lock for the
   build. Keep new indexes on hot tables in their own migration, expect
   the build time at the customer's row count, and schedule accordingly;
   the bounded lock wait above caps the queueing damage when the table is
   busy, at the price of a retry.

See also `docs/ops/deploy-and-migrations.md`.

## Other files in this folder

- `erd.md`: the entity relationship diagram of the core tables (the full list of models is `apps/api/prisma/schema.prisma`).
- `seed/`: reference data files (public holidays, the staff registry draft). `tools/staff-registry/check_registry.py` validates the staff registry files.
- `seed-plan.md`: the original plan of the synthetic seed data; the reference data that is actually seeded is in the migrations.

