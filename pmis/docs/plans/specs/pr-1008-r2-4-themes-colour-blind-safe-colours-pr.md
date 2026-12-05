# R2-4 themes: colour-blind safe colours + print polish (0991)

Spec note for PR #1008, extracted from the diff against its base branch (`feat/motion-levels`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R2-4 themes: colour-blind safe colours + print polish (0991)
- Base branch: `feat/motion-levels`
- Size: 18 files changed, 186 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0991_colour_vision.sql, 991_colour_vision.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (4): depth, colour_vision, standard, safe
- ar (4): depth, colour_vision, standard, safe

## Tests added
- colour_vision: in the options, standard by default, chosen personally, validated (`apps/api/test/ui-identity.test.ts`)
- R2-4: colour_vision safe paints its attribute and standard removes it (`apps/web/src/lib/appearance.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0991_colour_vision/migration.sql`
- `apps/api/src/settings/ui-prefs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/styles/appearance.css`
- `apps/web/src/styles/index.css`
- `contracts/openapi.yaml`
- `db/sql/0991_colour_vision.sql`
- `db/sql/991_colour_vision.sql`
Tests:
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/lib/appearance.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-colour-vision-print.md`
