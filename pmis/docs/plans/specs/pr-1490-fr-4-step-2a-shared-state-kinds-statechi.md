# FR-4 step 2a: shared state kinds, StateChip and the tone-map guard

Spec note for PR #1490, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-4 step 2a: shared state kinds, StateChip and the tone-map guard
- Base branch: `main`
- Size: 16 files changed, 704 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1382_fr4_state_kind.sql
- Contract (`contracts/openapi.yaml`): changed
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
- FR-4: the kind of a list value (`apps/api/test/fr4-state-kind.test.ts`)
- defaults to neutral, accepts the seven kinds and refuses any other, in the editor and in the database (`apps/api/test/fr4-state-kind.test.ts`)
- backfills the shipped state lists by their codes and leaves the rest neutral (`apps/api/test/fr4-state-kind.test.ts`)
- the register field options carry the kind (`apps/api/test/fr4-state-kind.test.ts`)
- FR-4 StateChip (`apps/web/src/components/StateChip.test.tsx`)
- draws each of the seven kinds with its own tone pair (`apps/web/src/components/StateChip.test.tsx`)
- a value colour wins over the kind tone (`apps/web/src/components/StateChip.test.tsx`)
- the fixed table maps the record states and an unknown code is neutral (`apps/web/src/components/StateChip.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1382_fr4_state_kind/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/registers/list-catalogues.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/StateChip.tsx`
- `apps/web/src/lib/stateKinds.ts`
- `contracts/openapi.yaml`
- `db/sql/1382_fr4_state_kind.sql`
- `tools/check-tone-maps.sh`
Tests:
- `apps/api/test/fr4-state-kind.test.ts`
- `apps/api/test/levels-permits-p11.test.ts`
- `apps/web/src/components/StateChip.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-fr4-state-chip.md`
- `docs/changelog-fragments/2026-12-01-fr4-state-kind.md`
