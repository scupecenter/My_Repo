# LH-3: merged links resolve at read time, generic no-access entry (R3-18)

Spec note for PR #1388, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-3: merged links resolve at read time, generic no-access entry (R3-18)
- Base branch: `main`
- Size: 11 files changed, 189 insertions(+), 4 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1001_link_merge_follow.sql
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
- en (2): linked_no_access, linked_merged
- ar (2): linked_no_access, linked_merged

## Tests added
- merged links resolve at read time (migration 1001) (`apps/api/test/register-links.test.ts`)
- shows the live survivor as merged, and one generic no-access entry for a cycle, a missing target and a chain over the cap (`apps/api/test/register-links.test.ts`)
- shows a merged survivor chip and one generic entry for a link the caller cannot read (`apps/web/src/components/siteLinkedRecords.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1001_link_merge_follow/migration.sql`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/components/SiteLinkedRecords.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `contracts/openapi.yaml`
- `db/sql/1001_link_merge_follow.sql`
Tests:
- `apps/api/test/register-links.test.ts`
- `apps/web/src/components/siteLinkedRecords.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-lh3-merge-follow.md`
