# R12 Last changed by in the alerts settings (draft)

Spec note for PR #1613, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R12 Last changed by in the alerts settings (draft)
- Base branch: `main`
- Size: 15 files changed, 203 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /alerts-last-changed (`apps/api/src/settings/settings-screens.controller.ts`)

## Contract paths added
- /settings/alerts-last-changed

## Schema models added
- none

## Settings keys referenced
- notifications.policy
- notifications.personal
- tasks.idle_alert
- expiry.radar
- ui.features
- mail.notification_kinds

## Strings added (key names)
- en (2): line, system
- ar (2): line, system

## Tests added
- GET /settings/alerts-last-changed (contract 0.15.1572) (`apps/api/test/alerts-last-changed.test.ts`)
- a System Admin sees the latest change of an alert setting with the person; others are refused (`apps/api/test/alerts-last-changed.test.ts`)
- LastChangedBy (`apps/web/src/components/lastChangedBy.test.tsx`)
- shows the name for a changed setting (`apps/web/src/components/lastChangedBy.test.tsx`)
- shows nothing for a setting never changed (`apps/web/src/components/lastChangedBy.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/settings/settings-screens.controller.ts`
- `apps/api/src/settings/settings-screens.service.ts`
- `apps/web/src/api/alertsLastChanged.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/LastChangedBy.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/alerts-last-changed.test.ts`
- `apps/web/src/components/lastChangedBy.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-last-changed-by.md`
