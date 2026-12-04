# LH-3: merge follow in related panel and relations map, void warning (R3-18)

Spec note for PR #1389, extracted from the diff against its base branch (`feat/lh3-merge-follow`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-3: merge follow in related panel and relations map, void warning (R3-18)
- Base branch: `feat/lh3-merge-follow`
- Size: 23 files changed, 399 insertions(+), 21 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1501_status_update_teams_list.sql, 1900_link_merge_follow_readers.sql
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
- en (3): void_linked, no_access, merged
- ar (3): void_linked, no_access, merged

## Tests added
- merge follow in the related panel and the relations map (migration 1900) (`apps/api/test/register-links.test.ts`)
- lists the survivor as merged, gives one generic no-access group otherwise, and counts merged rows apart from broken ones (`apps/api/test/register-links.test.ts`)
- site chain links (migration 1081) (`apps/api/test/register-links.test.ts`)
- declares the five links, same site, no check yet, and runs again without error (`apps/api/test/register-links.test.ts`)
- the team is the StatusUpdateTeam list (1424, audit B7): a list-added team posts; a deactivated team is refused but stays filterable (`apps/api/test/x-status.test.ts`)
- status updates: the team select reads the Settings list (${locale}) (`apps/web/e2e/status-update-teams.spec.ts`)
- RelatedRecords merge follow (R3-18) (`apps/web/src/components/RelatedRecords.test.tsx`)
- shows a merged survivor and one generic entry for a link that does not resolve (`apps/web/src/components/RelatedRecords.test.tsx`)
- RejectDialog notice (void warning) (`apps/web/src/components/RelatedRecords.test.tsx`)
- shows the notice only when one is given (`apps/web/src/components/RelatedRecords.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1501_status_update_teams_list/migration.sql`
- `apps/api/prisma/migrations/1900_link_merge_follow_readers/migration.sql`
- `apps/api/src/status-updates/status-updates.service.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RejectDialog.tsx`
- `apps/web/src/components/RelatedRecords.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.lists.ts`
- `apps/web/src/pages/StatusUpdates.tsx`
- `contracts/openapi.yaml`
- `db/sql/1501_status_update_teams_list.sql`
- `db/sql/1900_link_merge_follow_readers.sql`
Tests:
- `apps/api/test/register-links.test.ts`
- `apps/api/test/x-status.test.ts`
- `apps/web/e2e/status-update-teams.spec.ts`
- `apps/web/src/components/RelatedRecords.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-status-update-teams-list.md`
- `docs/changelog-fragments/2026-12-03-lh3-merge-follow-readers.md`
