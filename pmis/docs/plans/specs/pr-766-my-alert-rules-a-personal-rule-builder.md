# My alert rules: a personal rule builder

Spec note for PR #766, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: My alert rules: a personal rule builder
- Base branch: `main`
- Migration: 0838_my_alert_rules 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/notifications/notification-personal.controller.ts`
- `apps/api/src/notifications/notification-personal.service.ts`
Web:
- `apps/web/src/api/notificationPersonal.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/MyAlertRules.tsx`
- `apps/web/src/components/NotificationPersonalCard.test.tsx`
- `apps/web/src/components/NotificationPersonalCard.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/lib/notificationTitle.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/notificationPersonal.test.tsx`
## Tests
- `apps/api/test/my-alert-rules-rls.test.ts`
- `apps/api/test/my-alert-rules.test.ts`
- `apps/web/src/components/NotificationPersonalCard.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/notificationPersonal.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-my-alert-rules.md`
- `docs/customer/README.md`
- `docs/customer/my-alert-rules.md`
- `docs/ops/data-reset.md`
