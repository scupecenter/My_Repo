# feat(boards): card fields and lanes on every board

Spec note for PR #1172, extracted from the diff against its base branch (`feat/group-by-lists`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(boards): card fields and lanes on every board
- Base branch: `feat/group-by-lists`
- Size: 29 files changed, 502 insertions(+), 59 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0996_card_mode_defaults.sql, 996_card_mode_defaults.sql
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
- en (22): grant, grant_title, grant_note, granted, grant_unresolved, fields, fields_reset, lane_site, lane_sla, lane_region, f_region, f_contractor, f_status, f_age, f_sla, f_ball, f_type, f_locked, f_state, f_holders, f_timing, f_note
- ar (22): grant, grant_title, grant_note, granted, grant_unresolved, fields, fields_reset, lane_site, lane_sla, lane_region, f_region, f_contractor, f_status, f_age, f_sla, f_ball, f_type, f_locked, f_state, f_holders, f_timing, f_note

## Tests added
- BoardOptions (card fields and lanes for every board) (`apps/web/src/components/BoardOptions.test.tsx`)
- starts with the screen defaults, switches a field on and back to the defaults (`apps/web/src/components/BoardOptions.test.tsx`)
- keeps the choices per screen on this device (`apps/web/src/components/BoardOptions.test.tsx`)
- splits cards into lanes by first appearance, or keeps one lane (`apps/web/src/components/BoardOptions.test.tsx`)
- Daily Plan board with card fields and lanes (`apps/web/src/components/BoardOptions.test.tsx`)
- draws the chosen lines of a card (`apps/web/src/components/BoardOptions.test.tsx`)
- splits a region column into lanes by a column (`apps/web/src/components/BoardOptions.test.tsx`)
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0996_card_mode_defaults/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/BoardOptions.tsx`
- `apps/web/src/components/DailyPlanBoard.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SitesBoard.tsx`
- `apps/web/src/components/TasksBoard.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Sites.tsx`
- `contracts/openapi.yaml`
- `db/sql/0996_card_mode_defaults.sql`
- `db/sql/996_card_mode_defaults.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/components/BoardOptions.test.tsx`
- `apps/web/src/components/requestAccess.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-03-pr-1172.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
