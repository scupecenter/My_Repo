# m208 BI feed: PostgreSQL test suites and customer connect guide (steps 6 and 7)

Spec note for PR #1758, extracted from the diff against `main` (the BI feed core, migration 1701, is already on main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: m208 BI feed: PostgreSQL test suites and customer connect guide (steps 6 and 7)
- Base branch: `main`
- Size: 10 files, tests and docs only
- Class: No runtime change: two API test suites and customer docs
- Migration: none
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
- BI feed paging and row cap (`apps/api/test/bi-feed-paging.test.ts`)
- caps the page size at the gate row cap and pages through the rows (`apps/api/test/bi-feed-paging.test.ts`)
- lists the datasets with the cap, audits the list, and refuses a bad page and an unknown key (`apps/api/test/bi-feed-paging.test.ts`)
- off by default (`apps/api/test/bi-feed.test.ts`)
- starts switched off and the gate refuses every angle until a System Admin switches it on (`apps/api/test/bi-feed.test.ts`)
- owner rules (`apps/api/test/bi-feed.test.ts`)
- validates the door: reason, row cap 100..5000, an owner when switching on, no System Admin or stranger as owner, If-Match (`apps/api/test/bi-feed.test.ts`)
- the token scope and the gate (`apps/api/test/bi-feed.test.ts`)
- mints the BI scope alone and only for a named owner, and reads as the owner (`apps/api/test/bi-feed.test.ts`)
- stops at once when the owner is removed or the feed is switched off (`apps/api/test/bi-feed.test.ts`)
- a row cap and an audit row for every read (`apps/api/test/bi-feed.test.ts`)
- reports the cap in force and writes one bi_feed_read row per read, none for a miss (`apps/api/test/bi-feed.test.ts`)
- region RLS is the owner’s (`apps/api/test/bi-feed.test.ts`)
- as the app role with the owner’s one region, the database returns only that region (`apps/api/test/bi-feed.test.ts`)
- the 0890 rate limit (`apps/api/test/bi-feed.test.ts`)
- answers 429 past 120 calls a minute on the same token (`apps/api/test/bi-feed.test.ts`)

## Files
Code:
- `HANDOVER.md`
Tests:
- `apps/api/test/bi-feed-paging.test.ts`
- `apps/api/test/bi-feed.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-bi-feed-tests-guide.md`
- `docs/customer/README.md`
- `docs/customer/bi-feed-ar.md`
- `docs/customer/bi-feed.md`
- `docs/guides/bi-feed-customer-activation.md`
- `docs/plans/2026-12-04-pr-1758-m208-bi-feed-postgresql-test-suites-and-.md`
- `docs/plans/specs/pr-1758-m208-bi-feed-postgresql-test-suites-and-.md`
