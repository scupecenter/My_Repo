# R12: Last changed by under the notification policy and mail kinds

Spec note for PR #1640, extracted from the diff against its base branch (`feat/last-changed-r12`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R12: Last changed by under the notification policy and mail kinds
- Base branch: `feat/last-changed-r12`
- Size: 7 files changed, 49 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/web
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
- notifications.policy
- tasks.idle_alert
- expiry.radar
- ui.features
- mail.notification_kinds

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- last changed line on the alert settings (`apps/web/src/pages/settings/lastChangedPlaced.test.tsx`)
- shows under the notification policy (`apps/web/src/pages/settings/lastChangedPlaced.test.tsx`)
- is quiet under the mail kinds when that setting was never changed (`apps/web/src/pages/settings/lastChangedPlaced.test.tsx`)
- shows under the idle-task alert (`apps/web/src/pages/settings/lastChangedPlaced.test.tsx`)
- shows under the interface features, as the system when there is no user (`apps/web/src/pages/settings/lastChangedPlaced.test.tsx`)
- shows under the expiry radar settings (`apps/web/src/pages/settings/lastChangedPlaced.test.tsx`)

## Files
Code:
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/ExpiryRadar.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/MailKinds.tsx`
- `apps/web/src/pages/settings/Notifications.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
Tests:
- `apps/web/src/pages/settings/lastChangedPlaced.test.tsx`
Docs:
- none
