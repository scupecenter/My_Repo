# LH-14 re-land: derive store mode (of #985, migration 1765)

Spec note for PR #1723, extracted from the diff against its base branch (`feat/fr2-record-links-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-14 re-land: derive store mode (of #985, migration 1765)
- Base branch: `feat/fr2-record-links-v2`
- Size: 16 files changed, 642 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1765_derive_store_mode.sql, app_grants.sql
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
- en (4): mode, mode_show, mode_store, mode_note
- ar (4): mode, mode_show, mode_store, mode_note

## Tests added
- derive store mode (`apps/api/test/derive-store.test.ts`)
- refuses an unknown mode and stores the value of a store rule, then follows the source (`apps/api/test/derive-store.test.ts`)
- keeps the stored tables out of reach of the app role (`apps/api/test/derive-store.test.ts`)
- related panel: no id, title or count of a record the caller may not read (`apps/api/test/link-leak-matrix.test.ts`)
- control: a caller with Sites and Quality in region 5 sees the region 5 snag and its count, not the region 6 one (`apps/api/test/link-leak-matrix.test.ts`)
- a caller with Sites only gets no snag group, no snag id or title, and no snag count (`apps/api/test/link-leak-matrix.test.ts`)
- a caller who cannot read the region of the record is told 404, with nothing about its links (`apps/api/test/link-leak-matrix.test.ts`)
- a caller with no Sites module is refused outright (`apps/api/test/link-leak-matrix.test.ts`)
- record-links: a link whose other end the caller may not read is not listed (`apps/api/test/link-leak-matrix.test.ts`)
- a caller with Sites in region 5 gets the route with no snag id or title in it (`apps/api/test/link-leak-matrix.test.ts`)
- a caller who cannot read the region of the record is told 404 (`apps/api/test/link-leak-matrix.test.ts`)
- a record that does not exist and a record that is hidden look the same (`apps/api/test/link-leak-matrix.test.ts`)
- search: a snag title is found only by a caller who may read snags in its region (`apps/api/test/link-leak-matrix.test.ts`)
- control: Quality in region 5 finds the region 5 snag only (`apps/api/test/link-leak-matrix.test.ts`)
- without Quality, no snag id, title or total comes back (`apps/api/test/link-leak-matrix.test.ts`)
- with Quality in another region, nothing of the region 5 or 6 snags is returned beyond that region (`apps/api/test/link-leak-matrix.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1765_derive_store_mode/migration.sql`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/settings/derive-rules.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/DeriveRules.tsx`
- `contracts/openapi.yaml`
- `db/sql/1765_derive_store_mode.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/derive-store.test.ts`
- `apps/api/test/link-leak-matrix.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-derive-store-mode.md`
- `docs/customer/record-links.md`
