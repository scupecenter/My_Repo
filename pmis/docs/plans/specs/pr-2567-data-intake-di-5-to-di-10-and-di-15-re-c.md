# Data intake DI-5 to DI-10 and DI-15, re-cut on main (replaces the stack under #952)

Spec note for PR #2567, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Data intake DI-5 to DI-10 and DI-15, re-cut on main (replaces the stack under #952)
- Base branch: `main`
- Migration: 3993_dedupe_suggestions 3994_merge_gate 3996_file_inbox 3997_contractor_merge 3998_quality_board 3999_header_aliases 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/data-quality/data-quality.service.ts`
- `apps/api/src/master-import/inbox-classify.ts`
- `apps/api/src/master-import/mapping.service.ts`
- `apps/api/src/master-import/master-import.controller.ts`
- `apps/api/src/settings/imports-settings.controller.ts`
- `apps/api/src/settings/imports-settings.service.ts`
- `apps/api/src/sites/site-merge.controller.ts`
- `apps/api/src/sites/site-merge.service.ts`
Web:
- `apps/web/src/api/contractorMerge.ts`
- `apps/web/src/api/dataQuality.ts`
- `apps/web/src/api/headerAliases.ts`
- `apps/web/src/api/masterImport.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/lib/pasteNames.test.ts`
- `apps/web/src/lib/pasteNames.ts`
- `apps/web/src/pages/IntakeReview.test.tsx`
- `apps/web/src/pages/IntakeReview.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/data-quality.test.ts`
- `apps/api/test/inbox-classify-unit.test.ts`
- `apps/api/test/intake-staging.test.ts`
- `apps/api/test/register-sheets.test.ts`
- `apps/web/src/lib/pasteNames.test.ts`
- `apps/web/src/pages/IntakeReview.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/masterImport.test.tsx`
- `apps/web/src/pages/settings/ContractorMerge.test.tsx`
- `apps/web/src/pages/settings/InboxSettings.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-contractor-merge.md`
- `docs/changelog-fragments/2026-11-29-di10-paste-names.md`
- `docs/changelog-fragments/2026-11-29-di15-header-aliases.md`
- `docs/changelog-fragments/2026-11-29-di5-dedupe-suggestions.md`
- `docs/changelog-fragments/2026-11-29-di5-merge-gate.md`
- `docs/changelog-fragments/2026-11-29-di7-file-inbox.md`
- `docs/changelog-fragments/2026-11-29-di8-quality-board.md`
- `docs/changelog-fragments/2026-11-29-di9-unlink.md`
