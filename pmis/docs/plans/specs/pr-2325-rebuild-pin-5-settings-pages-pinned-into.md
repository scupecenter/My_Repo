# Rebuild: PIN-5 Settings pages pinned into Favourites (from closed #1866)

Spec note for PR #2325, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Rebuild: PIN-5 Settings pages pinned into Favourites (from closed #1866)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/lib/settingsPins.ts`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsPins.test.tsx`
## Tests
- `apps/web/src/pages/settings/settingsPins.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-01-pinned-settings-pages.md`
