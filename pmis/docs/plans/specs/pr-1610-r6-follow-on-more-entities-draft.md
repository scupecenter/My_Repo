# R6 Follow on more entities (draft)

Spec note for PR #1610, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R6 Follow on more entities (draft)
- Base branch: `main`
- Size: 19 files changed, 950 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1571_follow_more_entities.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /snags/:id/follow (`apps/api/src/follow/follow.controller.ts`)
- DELETE /snags/:id/follow (`apps/api/src/follow/follow.controller.ts`)
- PUT /issues/:id/follow (`apps/api/src/follow/follow.controller.ts`)
- DELETE /issues/:id/follow (`apps/api/src/follow/follow.controller.ts`)
- PUT /risks/:id/follow (`apps/api/src/follow/follow.controller.ts`)
- DELETE /risks/:id/follow (`apps/api/src/follow/follow.controller.ts`)

## Contract paths added
- /snags/{id}/follow
- /issues/{id}/follow
- /risks/{id}/follow

## Schema models added
- none

## Settings keys referenced
- common.loading
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (8): p_followed_changed, title, note, enabled, enabled_hint, snag, issue, risk
- ar (8): p_followed_changed, title, note, enabled, enabled_hint, snag, issue, risk

## Tests added
- the follow_more section (1571): seeded off, checked, saved on its own and put back; following a snag is refused while it is off (`apps/api/test/ui-features.test.ts`)
- Follow more tab (`apps/web/src/pages/followMore.test.tsx`)
- is off by default (`apps/web/src/pages/followMore.test.tsx`)
- shows the switch off, the kinds disabled; turning it on opens them and enables save (`apps/web/src/pages/followMore.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1571_follow_more_entities/migration.sql`
- `apps/api/src/follow/follow.controller.ts`
- `apps/api/src/follow/follow.service.ts`
- `apps/web/src/api/followMore.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/FollowButton.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/notificationTitle.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/FollowMoreTab.tsx`
- `contracts/openapi.yaml`
- `db/sql/1571_follow_more_entities.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/followMore.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-follow-more.md`
