# LH-9 follow-up re-land on #1720 (R3-24, migration 1720)

Spec note for PR #1737, extracted from the diff against its base branch (`build/lh9-entity-page-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-9 follow-up re-land on #1720 (R3-24, migration 1720)
- Base branch: `build/lh9-entity-page-reland`
- Size: 20 files changed, 286 insertions(+), 29 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1720_entity_page_facts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- settings.ek_closed
- settings.ek_closed_note

## Strings added (key names)
- en (5): ek_closed, ek_closed_note, overdue_count, last_activity, open_page
- ar (5): ek_closed, ek_closed_note, overdue_count, last_activity, open_page

## Tests added
- counts open, overdue and last activity per group from the kind (1720), and keeps the closed states in Settings (`apps/api/test/entity-page.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1720_entity_page_facts/migration.sql`
- `apps/api/src/relations/entity-kinds.service.ts`
- `apps/api/src/relations/entity-page.service.ts`
- `apps/web/src/api/entityPage.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/EntityRelated.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/EntityPage.tsx`
- `apps/web/src/pages/settings/EntityKindsSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1720_entity_page_facts.sql`
Tests:
- `apps/api/test/entity-page.test.ts`
- `apps/web/src/pages/EntityPage.test.tsx`
- `apps/web/src/pages/settings/entityKindsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-entity-page-followups.md`
