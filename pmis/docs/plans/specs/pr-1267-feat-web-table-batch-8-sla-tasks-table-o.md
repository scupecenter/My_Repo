# feat(web): table batch 8, SLA tasks table on the table standard

Spec note for PR #1267, extracted from the diff against its base branch (`feat/cards-screens`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): table batch 8, SLA tasks table on the table standard
- Base branch: `feat/cards-screens`
- Size: 24 files changed, 272 insertions(+), 138 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0996_card_mode_defaults.sql, 996_card_mode_defaults.sql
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
- en (5): grant, grant_title, grant_note, granted, grant_unresolved
- ar (5): grant, grant_title, grant_note, granted, grant_unresolved

## Tests added
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0996_card_mode_defaults/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/0996_card_mode_defaults.sql`
- `db/sql/996_card_mode_defaults.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/pages/logs/logs.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-8.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
