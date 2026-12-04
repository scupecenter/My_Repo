# feat(charts): chart palette and chart text size (0998)

Spec note for PR #1173, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(charts): chart palette and chart text size (0998)
- Base branch: `main`
- Size: 18 files changed, 283 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0998_chart_prefs.sql, 998_chart_prefs.sql
- Contract (`contracts/openapi.yaml`): changed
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
- en (9): settings_mode, chart_palette, chart_text, default, colourblind, mono, small, standard, large
- ar (9): settings_mode, chart_palette, chart_text, default, colourblind, mono, small, standard, large

## Tests added
- 0998 chart_palette and chart_text: in the options, standard by default, chosen personally, validated (`apps/api/test/ui-identity.test.ts`)
- chart palette and chart text size (appearance dimensions) (`apps/web/src/components/chartPrefs.test.ts`)
- keeps the theme colours by default and swaps the status colours for the chosen set (`apps/web/src/components/chartPrefs.test.ts`)
- reads the text scale from the attribute (`apps/web/src/components/chartPrefs.test.ts`)
- scales explicit font sizes and sets the base size; the standard size leaves the option alone (`apps/web/src/components/chartPrefs.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0998_chart_prefs/migration.sql`
- `apps/api/src/settings/ui-prefs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/EChart.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/pages/Profile.tsx`
- `contracts/openapi.yaml`
- `db/sql/0998_chart_prefs.sql`
- `db/sql/998_chart_prefs.sql`
Tests:
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/components/chartPrefs.test.ts`
- `apps/web/src/lib/appearance.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1173.md`
