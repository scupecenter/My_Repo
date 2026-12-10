# L-A5: bulk linking

Spec note for PR #1223, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-A5: bulk linking
- Base branch: `main`
- Size: 9 files changed, 156 insertions(+)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- en (5): bulk_link, bulk_link_title, bulk_link_hint, bulk_link_field, bulk_link_sites
- ar (5): bulk_link, bulk_link_title, bulk_link_hint, bulk_link_field, bulk_link_sites

## Tests added
- commonSiteId (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- is the shared site, or null when the sites differ or are missing (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- BulkLinkDialog (L-A5) (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- applies the chosen link field and record to the selection (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- warns when a one-site link is used on records of different sites (`apps/web/src/components/BulkLinkDialog.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/BulkLinkDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/components/BulkLinkDialog.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-bulk-linking.md`
- `docs/ops/bulk-linking.md`
