# Seeded roles and teams with default permission presets (level 1 / level 2 / admin)

Spec note for PR #1257, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Seeded roles and teams with default permission presets (level 1 / level 2 / admin)
- Base branch: `main`
- Size: 14 files changed (exact head dc083513; recount on the live head before merge)
- Class: Behavior-changing: touches apps/api, db
- Migration: 1221_seed_role_presets.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- seeded role presets (`apps/api/test/seed-role-presets.test.ts`)
- seeds the roles with level 1 = data_entry, level 2 = team_lead, admin = system_admin (`apps/api/test/seed-role-presets.test.ts`)
- leaves the existing roles and their profiles as they were, and the new ones are not platform-locked except FIN_ADVISOR (`apps/api/test/seed-role-presets.test.ts`)
- Financial Advisor is a PMO position: PMO dashboard, central money modules, least-privilege defaults (`apps/api/test/seed-role-presets.test.ts`)
- PMO ownership and exclusive disbursement guard: non-advisor refused, active holder passes, expired assignment and suspended holder refused (`apps/api/test/seed-role-presets.test.ts`)
- two projects: region-scoped advisor passes project A and is refused for project B; money module required (`apps/api/test/seed-role-presets.test.ts`)
- seeds the five teams as empty groups with no admin flag, and adds no assignment (`apps/api/test/seed-role-presets.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1221_seed_role_presets/migration.sql`
- `db/sql/1221_seed_role_presets.sql`
Tests:
- `apps/api/test/seed-role-presets.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-seeded-role-presets.md`
- `docs/spec/seeded-roles.md`

