# feat(settings): settings bundle export and import with a per-key diff

Spec note for PR #2781, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(settings): settings bundle export and import with a per-key diff
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/lib/settingsBundle.test.ts`
- `apps/web/src/lib/settingsBundle.ts`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SettingsBundle.tsx`
## Tests
- `apps/web/src/lib/settingsBundle.test.ts`
## Docs
- `docs/changelog-fragments/settings-bundle.md`
