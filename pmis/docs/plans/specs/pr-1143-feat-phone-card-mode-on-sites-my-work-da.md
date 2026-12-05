# feat: phone card mode on Sites, My Work, Daily Plan and Register lists

Spec note for PR #1143, written in the verification pass from the diff against its base branch (feat/table-cards). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: phone card mode on Sites, My Work, Daily Plan and Register lists
- Base branch: `feat/table-cards`
- Migration: 0996_card_mode_defaults 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/components/PhoneCards.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/phoneCards.test.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/phoneCards.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1143.md`
