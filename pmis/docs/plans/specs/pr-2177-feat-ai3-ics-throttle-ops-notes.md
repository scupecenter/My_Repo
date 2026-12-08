# PR 2177: AI-3: throttle wrong calendar-feed links per address, ops note for webhook, mail outbox and web push delivery

Status: built in this draft PR (branch `feat/ai3-ics-throttle-ops-notes`). CI is the gate; the writer of this note ran nothing locally.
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
