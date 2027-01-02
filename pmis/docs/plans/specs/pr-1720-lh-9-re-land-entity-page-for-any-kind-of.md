# LH-9 re-land: entity page for any kind (of #986)

Spec note for PR #1720, extracted from the diff against its base branch (`feat/fr2-record-links-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-9 re-land: entity page for any kind (of #986)
- Base branch: `feat/fr2-record-links-v2`
- Size: 16 files changed, 361 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /:kind/:id/page (`apps/api/src/relations/entity-page.controller.ts`)

## Contract paths added
- /entities/{kind}/{id}/page

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (13): links, no_links, open_count, hidden, open_record, register_record, site, company, task, snag, document, warehouse_item, person
- ar (13): links, no_links, open_count, hidden, open_record, register_record, site, company, task, snag, document, warehouse_item, person

## Tests added
- entity page (`apps/api/test/entity-page.test.ts`)
- answers for a kind that has no related panel (register record) and for one that has (site) (`apps/api/test/entity-page.test.ts`)
- refuses an unknown kind or id, and a person without the module right gets 403 or 404 (`apps/api/test/entity-page.test.ts`)
- EntityPage (`apps/web/src/pages/EntityPage.test.tsx`)
- shows the record, its link groups with open counts, the related groups and the hidden count (`apps/web/src/pages/EntityPage.test.tsx`)
- says so when nothing is linked (`apps/web/src/pages/EntityPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/relations/entity-page.controller.ts`
- `apps/api/src/relations/entity-page.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/entityPage.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/EntityPage.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/entity-page.test.ts`
- `apps/web/src/pages/EntityPage.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-entity-page.md`
- `docs/customer/record-links.md`
