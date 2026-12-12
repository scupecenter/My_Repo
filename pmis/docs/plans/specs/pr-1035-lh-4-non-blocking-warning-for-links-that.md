# LH-4: non-blocking warning for links that fail the catalogue

Spec note for PR #1035, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-4: non-blocking warning for links that fail the catalogue
- Base branch: `main`
- Size: 13 files changed, 292 insertions(+)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1003_link_warnings.sql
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
- en (2): link_not_found, link_other_site
- ar (2): link_not_found, link_other_site

## Tests added
- link warning (`apps/api/test/link-warning-save-import.test.ts`)
- is reported by the staging of the data upload, which stores it on the row, and the staging owner may call it (`apps/api/test/link-warning-save-import.test.ts`)
- warns, never blocks, about a link value that fails the catalogue (1003) (`apps/api/test/register-links.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1003_link_warnings/migration.sql`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `contracts/openapi.yaml`
- `db/sql/1003_link_warnings.sql`
Tests:
- `apps/api/test/link-warning-save-import.test.ts`
- `apps/api/test/register-links.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-link-catalogue-warning.md`
