# Settings states: batch 14 - Document Library dialogs open with the shared fallback

Spec note for PR #2749, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Settings states: batch 14 - Document Library dialogs open with the shared fallback
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/logs/ChangeDiff.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/StatesFallback.b14.test.tsx`
## Tests
- `apps/web/src/pages/settings/StatesFallback.b14.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-settings-states-batch13.md`
- `docs/changelog-fragments/2026-12-04-settings-states-batch14.md`
