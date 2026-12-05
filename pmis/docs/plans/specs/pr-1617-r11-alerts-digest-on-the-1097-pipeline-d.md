# R11 alerts digest on the 1097 pipeline (draft)

Spec note for PR #1617, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R11 alerts digest on the 1097 pipeline (draft)
- Base branch: `main`
- Size: 16 files changed, 436 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1576_alerts_digest.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (10): t_alerts_digest, t_alerts_digest_manager, title, note, enabled, enabled_hint, expiry, sla, due, manager
- ar (10): t_alerts_digest, t_alerts_digest_manager, title, note, enabled, enabled_hint, expiry, sla, due, manager

## Tests added
- the alerts_digest section (1576): seeded off, checked, closed, saved on its own and put back; the function does nothing while it is off (`apps/api/test/ui-features.test.ts`)
- Digest tab (`apps/web/src/pages/alertsDigest.test.tsx`)
- is off by default (`apps/web/src/pages/alertsDigest.test.tsx`)
- shows the switch off, turning it on opens the parts and the save (`apps/web/src/pages/alertsDigest.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1576_alerts_digest/migration.sql`
- `apps/web/src/api/alertsDigest.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/notificationTitle.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/DigestTab.tsx`
- `contracts/openapi.yaml`
- `db/sql/1576_alerts_digest.sql`
Tests:
- `apps/api/test/settings-screens-api.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/alertsDigest.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-alerts-digest.md`
