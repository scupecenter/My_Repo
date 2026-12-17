# PR 2645: feat(calendar): team overlay on the Sites calendar (N-087)

Status: built in this draft PR (branch `feat/notify-channels`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- Regenerate schema.d.ts from openapi.yaml
- fix: remove duplicate keys in en.json/ar.json (merged to the more complete value, no key lost)
- feat(access): request access button on the locked-area state (N-045 option B)
- feat(settings): channels note on Outbound settings (N-063 first part)
- feat(calendar): team overlay on the Sites calendar (N-087)

## Where it changes
Web screens and components:
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/SitesCalendar.tsx`
- `apps/web/src/components/States.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`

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
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/components/teamOverlay.test.tsx`
- `apps/web/src/pages/settings/outboundSettings.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
