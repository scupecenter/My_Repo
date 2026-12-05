# PR 2159: feat(di5): dedupe suggestions, read only

Status: recut onto current main (branch `di/feat/di5-10-recut-on-main`). The original draft PR 2159 (head 61e77c4092) sat on an unrelated history with no merge base; this branch carries only its own files and re-applies its shared-file intent on main. PR 2159 stays open. CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- fix(settings): restore data file-limits/schedules sections, routes and imports lost in a union merge; drop duplicate headerAliases locale blocks (exact copies of main)
- mapping.service: drop the duplicate DI-15 header alias schema and methods (main has them)
- fix: complete the truncated useSetImportsMerge hook
- docs: point the re-cut history lines at the renumbered migrations (3994, 1629)
- feat(import): names from pasted text or an e-mail body (DI-10)
- feat(import): unlink and re-link a written name (DI-9)
- feat(import): written column names for register imports (DI-15)
- feat(data-quality): board covers every register, queue counts (DI-8)
- feat(intake): merge duplicate contractors (0937)
- feat(intake): DI-7 file inbox with rule-based classification (0936)

## Where it changes
Web screens and components:
- `apps/web/src/pages/IntakeReview.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/settings/ContractorMerge.tsx`
- `apps/web/src/pages/settings/HeaderAliases.tsx`
- `apps/web/src/pages/settings/Imports.tsx`
- `apps/web/src/pages/settings/Settings.tsx`

API code:
- `apps/api/src/data-quality/data-quality.service.ts`
- `apps/api/src/master-import/inbox-classify.ts`
- `apps/api/src/master-import/mapping.service.ts`
- `apps/api/src/master-import/master-import.controller.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/master-import/register-sheets.ts`
- `apps/api/src/settings/imports-settings.controller.ts`
- `apps/api/src/settings/imports-settings.service.ts`
- `apps/api/src/sites/site-merge.controller.ts`
- `apps/api/src/sites/site-merge.service.ts`

Migrations:
- `apps/api/prisma/migrations/3993_dedupe_suggestions/migration.sql`
- `apps/api/prisma/migrations/3994_merge_gate/migration.sql`
- `apps/api/prisma/migrations/3996_file_inbox/migration.sql`
- `apps/api/prisma/migrations/3997_contractor_merge/migration.sql`
- `apps/api/prisma/migrations/3998_quality_board/migration.sql`
- `apps/api/prisma/migrations/3999_header_aliases/migration.sql`
- and 6 more

## Contract and settings
Routes added to the contract: `/import-header-aliases`, `/import-intake/duplicates`, `/import-intake/inbox`, `/settings/contractor-merge`, `/settings/contractor-merge/log`, `/settings/contractor-merge/preview`, `/settings/imports/inbox`, `/settings/imports/merge`, `/settings/site-merge/log`.
Setting or catalogue keys seen in the diff: `admin.settings`, `common.save`, `e.is_active`, `imports.inbox`, `imports.merge`, `public.external_parties`, `settings.audited`.

## Language
New EN keys: 63. New AR keys: 63.

## Tests
- `apps/api/test/data-quality.test.ts`
- `apps/api/test/inbox-classify-unit.test.ts`
- `apps/api/test/intake-staging.test.ts`
- `apps/api/test/register-sheets.test.ts`
- `apps/web/src/lib/pasteNames.test.ts`
- `apps/web/src/pages/IntakeReview.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/masterImport.test.tsx`
- and 4 more

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
