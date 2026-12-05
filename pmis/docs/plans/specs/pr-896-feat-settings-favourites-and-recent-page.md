# feat(settings): favourites and recent pages kept in the profile (SL-8, 0926)

Spec note for PR #896, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(settings): favourites and recent pages kept in the profile (SL-8, 0926)
- Base branch: `main`
- Migration: 0926_settings_nav 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/settings/ui-prefs.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/lib/sidebarPrefs.ts`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SettingsFavourites.tsx`
- `apps/web/src/pages/settings/SettingsSearch.tsx`
- `apps/web/src/pages/settings/settingsFavourites.test.tsx`
## Tests
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/pages/settings/settingsFavourites.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-settings-favourites-search.md`
- `docs/reference/relations-map.md`
