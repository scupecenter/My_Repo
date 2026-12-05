# feat(settings): interface Confirmations card (BR-settings-ui-confirmations)

Spec note for PR #2733, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(settings): interface Confirmations card (BR-settings-ui-confirmations)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/ChangedBadge.tsx`
- `apps/web/src/components/ConfirmationsCard.tsx`
- `apps/web/src/components/CountdownConfirm.tsx`
- `apps/web/src/components/InfoBanner.tsx`
- `apps/web/src/components/SaveBar.tsx`
- `apps/web/src/components/Toast.tsx`
- `apps/web/src/components/Toggle.tsx`
- `apps/web/src/components/confirmationsCard.test.tsx`
- `apps/web/src/components/settingsUi.test.tsx`
- `apps/web/src/lib/confirmPrefs.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
## Tests
- `apps/web/src/components/confirmationsCard.test.tsx`
- `apps/web/src/components/settingsUi.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-settings-ui-confirmations-card.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-shared-components.md`
