# Who is working b1: register roster + ui.features presence (migration 1372)

Spec note for PR #1440, extracted from the diff against its base branch (`feat/who-working-spec`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Who is working b1: register roster + ui.features presence (migration 1372)
- Base branch: `feat/who-working-spec`
- Size: 13 files changed, 400 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1372_who_working.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET /editing/register (`apps/api/src/presence/presence.controller.ts`)

## Contract paths added
- /presence/editing/register

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- the register roster (Who is working b1, 0.15.1372, migration 1372) (`apps/api/test/presence.test.ts`)
- lists the editors of a register with record and away flag; only records the caller may read; never the caller (`apps/api/test/presence.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1372_who_working/migration.sql`
- `apps/api/src/presence/presence.controller.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `contracts/openapi.yaml`
- `db/sql/1372_who_working.sql`
Tests:
- `apps/api/test/presence.test.ts`
- `apps/api/test/ui-features.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-who-is-working-b1.md`
- `docs/reference/relations-map.md`
