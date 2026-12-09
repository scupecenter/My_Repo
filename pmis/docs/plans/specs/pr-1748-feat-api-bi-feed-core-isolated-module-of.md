# feat(api): BI feed core, isolated module, off by default (m208, step 2 of 7)

Status (checked against main 2026-12-09): 82 of 82 points executed, 0 open.

## Done (verified 2026-12-09)

Spec note for PR #1748, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(api): BI feed core, isolated module, off by default (m208, step 2 of 7)
- Base branch: `main`
- Size: 30 files changed, 1498 insertions(+), 69 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1701_bi_feed.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /datasets (`apps/api/src/bi/bi-feed.controller.ts`)
- GET /datasets/:key (`apps/api/src/bi/bi-feed.controller.ts`)
- GET /settings/bi-feed (`apps/api/src/bi/bi-settings.controller.ts`)
- PUT /settings/bi-feed (`apps/api/src/bi/bi-settings.controller.ts`)

## Contract paths added
- /bi/datasets
- /bi/datasets/{key}
- /settings/bi-feed

## Schema models added
- none

## Settings keys referenced
- reports.weekly_status
- reports.contractor_performance
- bifeed.title
- bifeed.note
- bifeed.enable
- bifeed.enable_note
- bifeed.row_cap
- bifeed.owners
- bifeed.owners_note
- bifeed.save
- bifeed.datasets
- bifeed.datasets_off
- bifeed.datasets_error
- bifeed.datasets_none
- bifeed.col_key
- bifeed.col_title
- bifeed.col_group
- bifeed.col_endpoint
- bifeed.guide
- bifeed.guide_common
- ui.guard_settings
- settings.audited
- bifeed.confirm_set
- bifeed.on
- bifeed.off_word

## Strings added (key names)
- en (36): section_data_bi, title, note, enable, enable_note, row_cap, owners, owners_note, save, datasets, datasets_off, datasets_none, datasets_error, col_key, col_title, col_group, col_endpoint, guide, guide_common, guide_powerbi_t, guide_powerbi, guide_excel_t, guide_excel, guide_tableau_t, guide_tableau
- ar (36): section_data_bi, title, note, enable, enable_note, row_cap, owners, owners_note, save, datasets, datasets_off, datasets_none, datasets_error, col_key, col_title, col_group, col_endpoint, guide, guide_common, guide_powerbi_t, guide_powerbi, guide_excel_t, guide_excel, guide_tableau_t, guide_tableau

## Tests added
- BI feed audit carries the token id (`apps/api/test/bi-feed-audit-token.test.ts`)
- passes the token id for the dataset list and for a page read (`apps/api/test/bi-feed-audit-token.test.ts`)
- passes null when the call has no token (`apps/api/test/bi-feed-audit-token.test.ts`)
- reports:bi_read token scope (`apps/api/test/bi-feed-routes.test.ts`)
- allows GET on /bi/datasets and one dataset (`apps/api/test/bi-feed-routes.test.ts`)
- refuses writes, other prefixes and a lookalike prefix (`apps/api/test/bi-feed-routes.test.ts`)
- is not reached by the other scopes (`apps/api/test/bi-feed-routes.test.ts`)
- Settings, BI feed (`apps/web/src/pages/settings/biFeed.test.tsx`)
- is off by default; naming an owner and turning it on lists the datasets for that owner (`apps/web/src/pages/settings/biFeed.test.tsx`)
- refuses the dataset list to an admin who is not a named owner (`apps/web/src/pages/settings/biFeed.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1701_bi_feed/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/auth/token-routes.ts`
- `apps/api/src/bi/bi-dataset-source.ts`
- `apps/api/src/bi/bi-feed.controller.ts`
- `apps/api/src/bi/bi-feed.service.ts`
- `apps/api/src/bi/bi-settings.controller.ts`
- `apps/api/src/bi/bi-settings.service.ts`
- `apps/api/src/bi/bi.providers.ts`
- `apps/api/src/security/api-tokens.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/BiFeed.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1701_bi_feed.sql`
Tests:
- `apps/api/test/bi-feed-audit-token.test.ts`
- `apps/api/test/bi-feed-routes.test.ts`
- `apps/web/src/pages/settings/biFeed.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-bi-feed-base.md`
- `docs/customer/bi-feed.md`
- `docs/guides/bi-feed-template.pq`
- `docs/guides/bi-gateway-setup.md`
- `docs/guides/bi-power-bi.md`
- `docs/spec/bi-feed.md`
