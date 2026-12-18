# Database: how migrations work

There are two places where SQL lives, and they are kept the same on purpose.

## 1. `apps/api/prisma/migrations/NNNN_name/migration.sql` (the source that runs)

- This is what a server applies. The installer (`tools/install/install-ubuntu.sh`, also used by `update.sh`) runs each folder in name order, each one in a transaction together with its row in `sham_admin.migrations`. See `docs/ops/deploy-and-migrations.md`.
- The tests use the same folders: `apps/api/test/global-setup.ts` creates an empty database and applies every migration in order, then `db/sql/app_grants.sql`. The API job of CI therefore replays the whole history on an empty database on every pull request.
- This is what a server applies. The installer (`tools/install/install-ubuntu.sh`, also used by `update.sh`) runs each folder in name order, each one in a transaction together with its row in `pmis_admin.migrations`. See `docs/ops/deploy-and-migrations.md`.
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

## Index builds on large tables (CONCURRENTLY)

A plain `CREATE INDEX` inside the migration transaction holds a share lock
for the whole build while writes queue behind it; the installer's bounded
60s `lock_timeout` caps the queueing damage at the price of a retry. For a
hot, large table, put the index in its own migration whose first line is
`-- sham:no-transaction` and which contains only
`CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS <name> ON ...` statements
(unqualified names, public schema). The installer and the API test setup
then run it outside a transaction under the migration advisory lock with
the same bounded lock wait, drop a same-named INVALID index left by a
crashed build before retrying, verify every named index is valid, and only
then record the migration, so a crash before the record heals on re-run.
Anything else in a marked migration, and CONCURRENTLY without the marker,
is refused by `tools/checks/check-concurrent-index-migrations.mjs` in CI
and again by the installer before anything runs.

## If a migration fails on a server

See `docs/ops/deploy-and-migrations.md`, section 3.

## Other files in this folder

- `erd.md`: the entity relationship diagram of the core tables (the full list of models is `apps/api/prisma/schema.prisma`).
- `seed/`: reference data files (public holidays, the staff registry draft). `tools/staff-registry/check_registry.py` validates the staff registry files.
- `seed-plan.md`: the original plan of the synthetic seed data; the reference data that is actually seeded is in the migrations.

