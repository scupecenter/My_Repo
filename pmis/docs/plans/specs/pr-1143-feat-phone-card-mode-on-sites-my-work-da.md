# feat: phone card mode on Sites, My Work, Daily Plan and Register lists (DS-3, 0996)

Spec note for PR #1143, extracted from the diff against its base branch (`feat/table-cards`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: phone card mode on Sites, My Work, Daily Plan and Register lists (DS-3, 0996)
- Base branch: `feat/table-cards`
- Size: 32 files changed, 790 insertions(+), 44 deletions(-)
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
- en (9): grant, grant_title, grant_note, granted, grant_unresolved, cards, cards_hint, cards_off, cards_line
- ar (9): grant, grant_title, grant_note, granted, grant_unresolved, cards, cards_hint, cards_off, cards_line

## Tests added
- the cards section (0996): screens that keep the table and the two key lines, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- DS-3 phone cards (0996) (`apps/web/src/components/phoneCards.test.tsx`)
- shows cards on a phone with the default lines, and the toggle opens the full table (`apps/web/src/components/phoneCards.test.tsx`)
- shows the table on a wide screen (`apps/web/src/components/phoneCards.test.tsx`)
- the settings editor turns a screen off and sets its lines (`apps/web/src/components/phoneCards.test.tsx`)
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0996_card_mode_defaults/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/components/PhoneCards.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/0996_card_mode_defaults.sql`
- `db/sql/996_card_mode_defaults.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/phoneCards.test.tsx`
- `apps/web/src/components/requestAccess.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-03-pr-1143.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
