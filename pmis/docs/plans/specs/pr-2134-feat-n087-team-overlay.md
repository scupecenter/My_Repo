# PR 2134: feat(calendar): team overlay on the Sites calendar (N-087)

Status: built in this draft PR (branch `feat/n087-team-overlay`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- docs: spec,plan for PR #2134 (spec/plan/HANDOVER/fragment completeness)
- test(api): field trips dots test dates counted from today (same fix as #2693)
- N-087 review fixes: overlay keeps the master rows (team rows first, month cap counts the rest), language-aware task names, localSignIn mirror regen
- feat(calendar): team overlay on the Sites calendar (N-087)

## Where it changes
Web screens and components:
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/SitesCalendar.tsx`

API code:
- `apps/api/src/insights/insights.controller.ts`
- `apps/api/src/insights/insights.service.ts`

Migrations:
- none

## Contract and settings
Routes added to the contract: `/reports/team-calendar`.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 3. New AR keys: 3.

## Tests
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/components/teamOverlay.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
