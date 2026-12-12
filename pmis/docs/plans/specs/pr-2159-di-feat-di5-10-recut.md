# PR 2159: feat(di5): dedupe suggestions, read only

Status: built in this draft PR (branch `di/feat/di5-10-recut`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- fix(settings): restore data file-limits/schedules sections, routes and imports lost in a union merge; drop duplicate headerAliases locale blocks (exact copies of main)
- mapping.service: drop the duplicate DI-15 header alias schema and methods (main has them)
- fix: complete the truncated useSetImportsMerge hook
- docs: point the re-cut history lines at the renumbered migrations (0935, 1629)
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
- `apps/api/prisma/migrations/0935_merge_gate/migration.sql` (DI-5 merge gate (0935): main's gate, taken in the main-in merge; the re-cut's duplicate migration was dropped)
- `apps/api/prisma/migrations/3996_file_inbox/migration.sql`
- `apps/api/prisma/migrations/3998_quality_board/migration.sql`
- `apps/api/prisma/migrations/3999_header_aliases/migration.sql`
- and 6 more

## Contract and settings
Routes added to the contract: `/import-header-aliases`, `/import-intake/duplicates`, `/import-intake/inbox`, `/settings/imports/inbox`, `/settings/imports/merge`, `/settings/site-merge/log`.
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

Deduplicated (decision: single carrier per piece): the contractor merge (3997: admin_merge_contractors, the /settings/contractor-merge routes, the ContractorMerge page) is carried by #3348 (8460, System Admin gate). It is removed from this PR. Follow-up for #3348: the merge door here used merge_allowed(), which also lets a holder of the delegated templates-edit right merge while the setting `imports.merge` is on; the carrier should allow the same gate (row FOLLOWUP-3348-GATE).
