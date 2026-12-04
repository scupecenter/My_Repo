# FINAL-R5 link enforcement switch (re-land of #1250, migration 1677)

Spec note for PR #1816, extracted from the diff against its base branch (`feat/fr2-record-links-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-R5 link enforcement switch (re-land of #1250, migration 1677)
- Base branch: `feat/fr2-record-links-v2`
- Size: 19 files changed, 368 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1677_link_enforcement.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /enforce-all (`apps/api/src/registers/register-links.controller.ts`)

## Contract paths added
- /settings/register-links/enforce-all

## Schema models added
- none

## Settings keys referenced
- links.all_title
- links.saved

## Strings added (key names)
- en (4): all_enforce, all_same_site, all_off, all_title
- ar (4): all_enforce, all_same_site, all_off, all_title

## Tests added
- link enforcement switch (FINAL-R5) (`apps/api/test/link-enforcement.test.ts`)
- is OFF by default, refuses a caller without the settings right, and flips the whole list audited with If-Match (`apps/api/test/link-enforcement.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1677_link_enforcement/migration.sql`
- `apps/api/src/registers/register-links.controller.ts`
- `apps/api/src/registers/register-links.service.ts`
- `apps/web/src/api/registerLinks.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registerLinks.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/1677_link_enforcement.sql`
Tests:
- `apps/api/test/link-enforcement.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-link-enforcement.md`
- `docs/customer/record-links.md`
- `docs/reference/relations-map.md`
