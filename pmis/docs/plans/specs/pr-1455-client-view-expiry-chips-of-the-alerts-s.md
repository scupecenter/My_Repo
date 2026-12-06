# Client view: expiry chips of the alerts strip, Settings option off by default (FINAL-D3)

Spec note for PR #1455, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Client view: expiry chips of the alerts strip, Settings option off by default (FINAL-D3)
- Base branch: `main`
- Size: 25 files changed, 826 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1377_guest_alerts_strip.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/guest-access/alerts-strip (`apps/api/src/dashboard/guest-alerts-strip.controller.ts`)
- PUT /settings/guest-access/alerts-strip (`apps/api/src/dashboard/guest-alerts-strip.controller.ts`)
- GET /dashboard/client-alerts-strip (`apps/api/src/dashboard/guest-alerts-strip.controller.ts`)

## Contract paths added
- /settings/guest-access/alerts-strip
- /dashboard/client-alerts-strip

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (5): title, note, hint, alerts, alerts_chip
- ar (5): title, note, hint, alerts, alerts_chip

## Tests added
- the client view alerts strip (`apps/api/test/guest-alerts-strip.test.ts`)
- is off by default: the setting reads false and the endpoint returns no chips (`apps/api/test/guest-alerts-strip.test.ts`)
- when on, shows only the chips of the caller\ (`apps/api/test/guest-alerts-strip.test.ts`)
- is changed only by an admin with a reason and a version, and records before and after (`apps/api/test/guest-alerts-strip.test.ts`)
- shows no alerts strip by default, and the expiry chips only after the Settings option is turned on (`apps/web/src/pages/Portal.test.tsx`)
- draws only expiry chips when the option is on, with no failed jobs or link health (`apps/web/src/pages/Portal.test.tsx`)
- client view alerts strip option (`apps/web/src/pages/settings/guestAlertsStrip.test.tsx`)
- is off by default, saves with a reason and moves the version (`apps/web/src/pages/settings/guestAlertsStrip.test.tsx`)
- the server refuses a missing reason and a stale version (`apps/web/src/pages/settings/guestAlertsStrip.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1377_guest_alerts_strip/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/guest-alerts-strip.controller.ts`
- `apps/api/src/dashboard/guest-alerts-strip.schema.ts`
- `apps/api/src/dashboard/guest-alerts-strip.service.ts`
- `apps/web/src/api/dashboardSettings.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Portal.tsx`
- `apps/web/src/pages/settings/GuestAccess.tsx`
- `apps/web/src/pages/settings/GuestAlertsStripOption.tsx`
- `contracts/openapi.yaml`
- `db/sql/1377_guest_alerts_strip.sql`
Tests:
- `apps/api/test/guest-alerts-strip.test.ts`
- `apps/web/e2e/home-pins.spec.ts`
- `apps/web/src/pages/Portal.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/guestAlertsStrip.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-client-alerts-strip.md`
- `docs/reference/relations-map.md`
- `docs/spec/client-alerts-strip.md`
