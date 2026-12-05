# Per-link required before submit, off by default (R-b, migration 2090)

Spec note for PR #1925, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Per-link required before submit, off by default (R-b, migration 2090)
- Base branch: `main`
- Size: 15 files changed, 315 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2090_link_required_before_submit.sql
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
- en (1): required_before_submit
- ar (1): required_before_submit

## Tests added
- R-b: every link starts with required_before_submit off; the System Admin switches it on and off with a reason, and it is audited (`apps/api/test/link-catalogue.test.ts`)
- register links: required before submit (`apps/web/src/pages/registerLinksRequired.test.tsx`)
- starts off, switches on with a reason and stays on after the save (`apps/web/src/pages/registerLinksRequired.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2090_link_required_before_submit/migration.sql`
- `apps/api/src/registers/register-links.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/2090_link_required_before_submit.sql`
Tests:
- `apps/api/test/link-catalogue.test.ts`
- `apps/web/src/pages/registerLinksRequired.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-link-required-before-submit.md`
- `docs/ops/trigger-budget.json`
- `docs/ops/trigger-load.md`
