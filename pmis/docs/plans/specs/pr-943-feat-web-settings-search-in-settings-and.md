# feat(web): settings search in Settings and the command bar (SL-1, UX-1 search)

Spec note for PR #943, written in the verification pass from the diff against its base branch (feat/command-bar-v2). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): settings search in Settings and the command bar (SL-1, UX-1 search)
- Base branch: `feat/command-bar-v2`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
Web:
- `apps/web/src/components/CommandPalette.test.tsx`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/lib/settingsSearch.test.ts`
- `apps/web/src/lib/settingsSearch.ts`
- `apps/web/src/lib/settingsTabs.ts`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SettingsSearch.tsx`
- `apps/web/src/pages/settings/settingsSearch.test.tsx`
## Tests
- `apps/web/src/components/CommandPalette.test.tsx`
- `apps/web/src/lib/settingsSearch.test.ts`
- `apps/web/src/pages/settings/settingsSearch.test.tsx`
## Docs
