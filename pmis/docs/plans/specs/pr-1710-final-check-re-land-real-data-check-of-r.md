# FINAL-CHECK re-land: real-data check of register links (of #1215)

Spec note for PR #1710, extracted from the diff against its base branch (`build/lh12-link-health-page-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-CHECK re-land: real-data check of register links (of #1215)
- Base branch: `build/lh12-link-health-page-reland`
- Size: 11 files changed, 240 insertions(+), 1 deletion(-)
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
- links.final_title
- links.final_hint
- links.final_script

## Strings added (key names)
- en (8): section_registers_final-check, final_title, final_hint, final_orphans, final_on_broken, final_ready, final_unlinked, final_script
- ar (8): section_registers_final-check, final_title, final_hint, final_orphans, final_on_broken, final_ready, final_unlinked, final_script

## Tests added
- final-check SQL (`apps/api/test/final-check-sql.test.ts`)
- every query runs and returns the columns the report reads (`apps/api/test/final-check-sql.test.ts`)
- runs in a read only session: a write is refused (`apps/api/test/final-check-sql.test.ts`)
- final-check report (`apps/web/src/finalCheckScript.test.ts`)
- marks broken records and an enforced link with broken records as FAIL (`apps/web/src/finalCheckScript.test.ts`)
- is all OK on clean data (`apps/web/src/finalCheckScript.test.ts`)
- FinalCheckPanel (`apps/web/src/pages/settings/FinalCheckPanel.test.tsx`)
- counts broken links and the links that can be switched on (`apps/web/src/pages/settings/FinalCheckPanel.test.tsx`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/FinalCheckPanel.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `tools/final-check.mjs`
Tests:
- `apps/api/test/final-check-sql.test.ts`
- `apps/web/src/finalCheckScript.test.ts`
- `apps/web/src/pages/settings/FinalCheckPanel.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-final-check.md`
- `docs/ops/final-check.md`
