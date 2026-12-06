# FINAL-N4: Hub with a capital H in every English label

Spec note for PR #1199, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-N4: Hub with a capital H in every English label
- Base branch: `main`
- Size: 9 files changed, 54 insertions(+), 23 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- en (13): title, widgets_note, change_days_note, all_hidden, settings_hint, group_data, finance_hub, data_hub, section_screens_data-hub, section_screens_finance-hub, behaviour_note, poll_data_hub_seconds, kind_advance_unsettled_help
- ar (0): none

## Tests added
- Data Hub landing (`apps/web/src/pages/dataHub.test.tsx`)
- Finance Hub landing (`apps/web/src/pages/financeHub.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
Tests:
- `apps/web/e2e/walk-datahub.spec.ts`
- `apps/web/src/pages/dataHub.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1199.md`
