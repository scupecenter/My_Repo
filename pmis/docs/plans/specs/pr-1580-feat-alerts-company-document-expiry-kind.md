# feat(alerts): company document expiry kind for the alert rules (1511)

Spec note for PR #1580, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(alerts): company document expiry kind for the alert rules (1511)
- Base branch: `main`
- Size: 16 files changed, 299 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1511_company_doc_expiry_kind.sql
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
- en (2): kind_company_doc_expiry, kind_company_doc_expiry_help
- ar (2): kind_company_doc_expiry, kind_company_doc_expiry_help

## Tests added
- company_doc_expiry alert kind (`apps/api/test/alert-rules-company-doc-kind.test.ts`)
- the mirror is identical to the migration (`apps/api/test/alert-rules-company-doc-kind.test.ts`)
- the migration widens the check and both evaluators (`apps/api/test/alert-rules-company-doc-kind.test.ts`)
- the API lists the kind with no params (`apps/api/test/alert-rules-company-doc-kind.test.ts`)
- the contract and the web mock accept the kind (`apps/api/test/alert-rules-company-doc-kind.test.ts`)
- company_doc_expiry alert rule (1511) (`apps/api/test/alert-rules.test.ts`)
- fires once per document and week for an expired or due document, and not for a valid one (`apps/api/test/alert-rules.test.ts`)

## Files
Code:
- `apps/api/prisma/migrations/1511_company_doc_expiry_kind/migration.sql`
- `apps/api/src/settings/alert-rules.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `contracts/openapi.yaml`
- `db/sql/1511_company_doc_expiry_kind.sql`
Tests:
- `apps/api/test/alert-rules-api.test.ts`
- `apps/api/test/alert-rules-company-doc-kind.test.ts`
- `apps/api/test/alert-rules.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-company-doc-expiry-kind.md`
- `docs/ops/company-doc-expiry-alert.md`
- `docs/reference/relations-map.md`
