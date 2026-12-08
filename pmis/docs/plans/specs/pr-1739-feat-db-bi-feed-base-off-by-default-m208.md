# feat(db): BI feed base, off by default (m208, step 1 of 6)

Spec note for PR #1739, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(db): BI feed base, off by default (m208, step 1 of 6)
- Base branch: `main`
- Size: 7 files changed, 687 insertions(+), 65 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 1701_bi_feed.sql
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
- the base is switched off (`apps/api/test/bi-feed.test.ts`)
- has the setting off, with no owner and the default row cap (`apps/api/test/bi-feed.test.ts`)
- adds the BI scope next to the six read scopes (`apps/api/test/bi-feed.test.ts`)
- refuses the gate while the feed is off, even for a named account (`apps/api/test/bi-feed.test.ts`)
- the door admin_set_bi_feed (`apps/api/test/bi-feed.test.ts`)
- is for a System Admin only (`apps/api/test/bi-feed.test.ts`)
- switches the feed on for a named ordinary account, shows it in the state and writes one audit row (`apps/api/test/bi-feed.test.ts`)
- refuses a missing reason, a row cap outside 100 to 5000, no owner while switching on, and an unchanged setting (`apps/api/test/bi-feed.test.ts`)
- refuses a System Admin or an inactive account as an owner (`apps/api/test/bi-feed.test.ts`)
- the gate and the token (`apps/api/test/bi-feed.test.ts`)
- lets a named owner pass and returns the row cap; refuses anyone else (`apps/api/test/bi-feed.test.ts`)
- makes a BI token only for a named owner, only alone, and only while the feed is on (`apps/api/test/bi-feed.test.ts`)
- the feed stops at once (`apps/api/test/bi-feed.test.ts`)
- refuses the gate the moment the owner is removed or the feed is switched off (`apps/api/test/bi-feed.test.ts`)
- refuses a plain database write of the setting, and an owner list over 20 accounts (`apps/api/test/bi-feed.test.ts`)
- the audit of a read (`apps/api/test/bi-feed.test.ts`)
- writes one bi_feed_read row with the dataset, the rows, the page and the token id (`apps/api/test/bi-feed.test.ts`)
- refuses a dataset key that is not a plain key (`apps/api/test/bi-feed.test.ts`)
- the files (`apps/api/test/bi-feed.test.ts`)
- keeps the migration and its db/sql mirror byte-identical (`apps/api/test/bi-feed.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1701_bi_feed/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `db/sql/1701_bi_feed.sql`
Tests:
- `apps/api/test/bi-feed.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-bi-feed-base.md`
- `docs/spec/bi-feed.md`
