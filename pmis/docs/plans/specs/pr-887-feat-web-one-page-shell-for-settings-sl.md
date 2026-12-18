# feat(web): one page shell for Settings (SL-2)

Spec note for PR #887, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): one page shell for Settings (SL-2)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/pages/masterImport.test.tsx`
- `apps/web/src/pages/settings/CapacitySettings.tsx`
- `apps/web/src/pages/settings/CommentThreadsSettings.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/DeriveRules.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
- `apps/web/src/pages/settings/ExpiryRadar.tsx`
- `apps/web/src/pages/settings/GecolOrderWarnings.tsx`
- `apps/web/src/pages/settings/GoalsSettings.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/KanbanWip.tsx`
## Tests
- `apps/web/src/pages/masterImport.test.tsx`
- `apps/web/src/pages/settings/settingsShell.test.tsx`
- `apps/web/src/pages/teamScopeMatch.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-settings-shell-batch1.md`
- `docs/changelog-fragments/2026-12-03-settings-shell-batch2.md`
- `docs/changelog-fragments/2026-12-03-settings-shell-batch3.md`
- `docs/changelog-fragments/2026-12-03-settings-shell-batch4.md`
