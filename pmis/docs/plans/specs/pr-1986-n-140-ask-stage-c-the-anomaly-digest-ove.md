# N-140 "Ask" stage C: the anomaly digest over the alert-rules results (migration 3230)

Spec note for PR #1986, extracted from the diff against its base branch (`n140-ask-stage-b`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-140 "Ask" stage C: the anomaly digest over the alert-rules results (migration 3230)
- Base branch: `n140-ask-stage-b`
- Size: 15 files changed, 211 insertions(+), 19 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3230_ask_stage_c.sql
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
- Ask stage C (anomaly digest, migration 3230) (`apps/api/test/ask.test.ts`)
- digests the caller\ (`apps/api/test/ask.test.ts`)
- an empty digest says so, never a made-up list (`apps/api/test/ask.test.ts`)
- Ask page, anomaly digest (stage C, migration 3230) (`apps/web/src/pages/askPage.test.tsx`)
- renders the digest of the caller\ (`apps/web/src/pages/askPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3230_ask_stage_c/migration.sql`
- `apps/api/src/ask/ask-intents.ts`
- `apps/api/src/ask/ask.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Ask.tsx`
- `contracts/openapi.yaml`
- `db/sql/3230_ask_stage_c.sql`
Tests:
- `apps/api/test/ask.test.ts`
- `apps/web/src/pages/askPage.test.tsx`
- `tests/db-security/cases/100_ask_door.sql`
Docs:
- `docs/changelog-fragments/2026-12-02-n140-ask-stage-c.md`
