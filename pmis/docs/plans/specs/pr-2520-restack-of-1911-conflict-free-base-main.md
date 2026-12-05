# Restack of #1911: conflict-free (base main merged in)

Spec note for PR #2520, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Restack of #1911: conflict-free (base main merged in)
- Base branch: `main`
- Migration: 2041_label_kinds_more 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/labels/labels.service.ts`
Web:
- `apps/web/src/api/labels.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/pages/MyLabels.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/warehouse.test.tsx`
## Tests
- `apps/api/test/labels.test.ts`
- `apps/web/src/pages/warehouse.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-01-label-kinds-more.md`
