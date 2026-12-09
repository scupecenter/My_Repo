# PR 2177: AI-3: throttle wrong calendar-feed links per address, ops note for webhook, mail outbox and web push delivery

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.
Type: Behavior change (API and/or web code).

## What it does
- regenerate schema.d.ts from the contract
- openapi.yaml valid again: quote the calendar feed description
- AI-3: throttle wrong calendar-feed links per address, ops note for webhook, mail outbox and web push delivery

## Where it changes
Web screens and components:
- none

API code:
- `apps/api/src/me/me.controller.ts`

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/api/test/calendar-feed.test.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.

## Done (verified 2026-12-09)

- Throttle wrong calendar-feed links per address: api me/me.controller.ts (limiter, comment on wrong links)
- Ops note for webhook, mail outbox and web push delivery: docs/ops/integration-delivery.md
- Test calendar-feed.test.ts: api/test/calendar-feed.test.ts
- Schema types regenerated, contract valid: on main
- Changelog fragment: docs/changelog-fragments/2026-12-03-ai3-ics-throttle-ops-notes.md
