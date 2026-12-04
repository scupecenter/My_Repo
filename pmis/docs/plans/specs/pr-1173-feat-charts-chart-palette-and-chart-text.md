# feat(charts): chart palette and chart text size (0998)

Spec note for PR #1173, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(charts): chart palette and chart text size (0998)
- Base branch: `main`
- Migration: 0998_chart_prefs 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/settings/ui-prefs.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/EChart.tsx`
- `apps/web/src/components/chartPrefs.test.ts`
- `apps/web/src/lib/appearance.test.ts`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/pages/Profile.tsx`
## Tests
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/components/chartPrefs.test.ts`
- `apps/web/src/lib/appearance.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1173.md`
