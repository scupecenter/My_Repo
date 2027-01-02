# N-140 "Ask" stage B: the local model tier over the governed semantic layer (migration 3220)

Spec note for PR #1981, extracted from the diff against its base branch (`n140-ask-stage-a`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-140 "Ask" stage B: the local model tier over the governed semantic layer (migration 3220)
- Base branch: `n140-ask-stage-a`
- Size: 16 files changed, 369 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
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
- en (0): none
- ar (0): none

## Tests added
- Ask stage B (local model, migration 3220) (`apps/api/test/ask.test.ts`)
- the door refuses tier local_model without an https endpoint, and takes a valid one (`apps/api/test/ask.test.ts`)
- a confirmed generated query validates against the catalogue and executes as the caller (`apps/api/test/ask.test.ts`)
- a confirmed query that fails the catalogue validation answers 422 (`apps/api/test/ask.test.ts`)
- an unreachable endpoint answers 503, never a made-up answer (`apps/api/test/ask.test.ts`)
- tier local_model with no endpoint configured answers 503 (`apps/api/test/ask.test.ts`)
- Ask page, local-model tier (stage B, migration 3220) (`apps/web/src/pages/askPage.test.tsx`)
- shows the generated query for confirmation and runs it only on confirm (`apps/web/src/pages/askPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/ask/ask-model.ts`
- `apps/api/src/ask/ask.service.ts`
- `apps/web/src/api/ask.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Ask.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/ask.test.ts`
- `apps/web/src/pages/askPage.test.tsx`
- `tests/db-security/cases/100_ask_door.sql`
Docs:
- `docs/changelog-fragments/2026-12-02-n140-ask-stage-b.md`
