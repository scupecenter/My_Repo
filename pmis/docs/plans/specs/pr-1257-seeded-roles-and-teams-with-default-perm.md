# Seeded roles and teams with default permission presets (level 1 / level 2 / admin)

Spec note for PR #1257, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Seeded roles and teams with default permission presets (level 1 / level 2 / admin)
- Base branch: `main`
- Size: 6 files changed, 160 insertions(+)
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
- leaves the existing roles and their profiles as they were, and the new ones are not platform-locked (`apps/api/test/seed-role-presets.test.ts`)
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
