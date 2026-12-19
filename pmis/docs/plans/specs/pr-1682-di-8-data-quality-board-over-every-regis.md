# DI-8: data quality board over every register (re-land, stacked on #890)

Spec note for PR #1682, extracted from the diff against its base branch (`feat/contractor-merge-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DI-8: data quality board over every register (re-land, stacked on #890)
- Base branch: `feat/contractor-merge-reland`
- Size: 12 files changed, 132 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1640_quality_board.sql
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
- en (4): check_register_required_empty, check_intake_waiting, check_register_required_empty_help, check_intake_waiting_help
- ar (4): check_register_required_empty, check_intake_waiting, check_register_required_empty_help, check_intake_waiting_help

## Tests added
- accepts the register checks of the board (1640) and gives the review queue counts only (`apps/api/test/data-quality.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1640_quality_board/migration.sql`
- `apps/api/src/data-quality/data-quality.service.ts`
- `apps/api/src/settings/imports-settings.controller.ts`
- `apps/web/src/api/dataQuality.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `contracts/openapi.yaml`
- `db/sql/1640_quality_board.sql`
Tests:
- `apps/api/test/data-quality.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-di8-quality-board.md`
