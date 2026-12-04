# feat(labels): snag, company and warehouse item labels (item 26, 2041)

Spec note for PR #1911, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(labels): snag, company and warehouse item labels (item 26, 2041)
- Base branch: `main`
- Migration: 2041_label_kinds_more

## Files
- `HANDOVER.md`
- `apps/api/prisma/migrations/2041_label_kinds_more/migration.sql`
- `apps/api/src/labels/labels.service.ts`
- `apps/web/src/api/labels.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.labels.ts`
- `apps/web/src/pages/MyLabels.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `contracts/openapi.yaml`
- `db/sql/2041_label_kinds_more.sql`
## Tests
- `apps/api/test/labels.test.ts`
- `apps/web/src/pages/warehouse.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-01-label-kinds-more.md`
