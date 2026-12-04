# feat(web): E4 paste, fill down and copy in the wide table

Spec note for PR #1013, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): E4 paste, fill down and copy in the wide table
- Base branch: `main`
- Migration: 3810_paste_cap_display 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SiteMasterGrid.test.tsx`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/components/WideTable.paste.test.tsx`
- `apps/web/src/components/WideTable.tsx`
- `apps/web/src/lib/tablePaste.test.ts`
- `apps/web/src/lib/tablePaste.ts`
- `apps/web/src/lib/tablePrefs.ts`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
## Tests
- `apps/api/test/w8-table-display.test.ts`
- `apps/web/src/components/SiteMasterGrid.test.tsx`
- `apps/web/src/components/WideTable.paste.test.tsx`
- `apps/web/src/lib/tablePaste.test.ts`
## Docs
- `docs/changelog-fragments/2026-11-29-e4-range-edit.md`
- `docs/changelog-fragments/2026-12-02-e4-paste-cap-validate.md`
