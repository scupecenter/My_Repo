# feat(presence): field-level Who is working (PRES-2, 0.15.1381)

Spec note for PR #1482, extracted from the diff against its base branch (`feat/who-working-b3`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(presence): field-level Who is working (PRES-2, 0.15.1381)
- Base branch: `feat/who-working-b3`
- Size: 18 files changed, 286 insertions(+), 25 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021608_presence_field.sql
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
- en (1): field_editing
- ar (1): field_editing

## Tests added
- the field-level phase (0.15.1381, migration 1381): a ping can name the field; the reads return it; invalid is 422 (`apps/api/test/presence.test.ts`)
- presence field (${c.suffix}) (`apps/web/e2e/presence-field.spec.ts`)
- the hover card shows the field the colleague is on (`apps/web/e2e/presence-field.spec.ts`)
- a grid cell edit pings the field (`apps/web/e2e/presence-field.spec.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021608_presence_field/migration.sql`
- `apps/api/src/presence/presence.controller.ts`
- `apps/web/src/api/presence.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterPresence.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.presence.ts`
- `apps/web/src/pages/Register.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021608_presence_field.sql`
Tests:
- `apps/api/test/presence.test.ts`
- `apps/web/e2e/presence-field.spec.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-presence-field.md`
- `docs/reference/relations-map.md`
