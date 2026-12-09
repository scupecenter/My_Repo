# feat(warehouse): installed quantity of a site item follows the As-Built record

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Spec note for PR #1988, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): installed quantity of a site item follows the As-Built record
- Base branch: `main`
- Size: 9 files changed, 302 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, db
- Migration: 3900_wh_site_installed_qty.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- materials flow, installed column (G-10) (`apps/api/test/wh-installed-flow.test.ts`)
- shows the As-Built installed quantity of a linked item, and a linked item without a record shows 0 (`apps/api/test/wh-installed-flow.test.ts`)
- installed quantity of a site (`apps/api/test/wh-installed.test.ts`)
- is set from the As-Built record through the item link, and follows its changes (`apps/api/test/wh-installed.test.ts`)
- follows the item link and the active flag (`apps/api/test/wh-installed.test.ts`)
- ignores a value that is not a plain non-negative number (`apps/api/test/wh-installed.test.ts`)
- pmis_app cannot run the sync functions (`apps/api/test/wh-installed.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3900_wh_site_installed_qty/migration.sql`
- `apps/api/src/warehouse/materials-flow.service.ts`
- `db/sql/3900_wh_site_installed_qty.sql`
Tests:
- `apps/api/test/wh-installed-flow.test.ts`
- `apps/api/test/wh-installed.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-g10-site-installed-qty.md`
- `docs/specs/g10-site-installed-qty.md`

## Done (verified 2026-12-09)

- Migration 3900 and mirror: db/sql/3900_wh_site_installed_qty.sql
- Materials-flow service reads installed quantity from the As-Built record: api warehouse/materials-flow.service.ts
- Tests wh-installed-flow, wh-installed: api/test files exist
- Spec and changelog fragment: docs/specs/g10-site-installed-qty.md; fragments/2026-12-02-g10-site-installed-qty.md
