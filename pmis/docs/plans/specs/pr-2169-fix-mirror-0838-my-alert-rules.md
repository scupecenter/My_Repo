# PR 2169: feat(settings): Automation centre over the alert rules (migration 0612, contract 0.15.473)

Status: built in this draft PR (branch `fix/mirror-0838-my-alert-rules`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- My alert rules: row security forced on both tables, column grants only, CI test
- Point HANDOVER and openapi history at the renamed 0838 mirror
- Rename db/sql mirror to 0838_my_alert_rules.sql to match its migration (byte-identical)
- Regenerate schema
- Data reset docs and app grants for the personal alert rule tables
- Repair the alert rule list schema block and regenerate the api types
- fix(db): alert_rule joins mail_kind_catalogue in 0838; the test record is a global one
- Move myAlertRules() from the result interface into the jobs service class
- Regenerate schema
- Regenerate schema

## Where it changes
Web screens and components:
- `apps/web/src/components/MyAlertRules.tsx`
- `apps/web/src/components/NotificationPersonalCard.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/pages/settings/AutomationCentre.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`

API code:
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/notifications/notification-personal.controller.ts`
- `apps/api/src/notifications/notification-personal.service.ts`
- `apps/api/src/settings/alert-rules.controller.ts`
- `apps/api/src/settings/alert-rules.service.ts`

Migrations:
- `apps/api/prisma/migrations/0612_automation_centre/migration.sql`
- `apps/api/prisma/migrations/0614_automation_centre/migration.sql`
- `apps/api/prisma/migrations/0830_my_alert_rules/migration.sql`
- `apps/api/prisma/migrations/0838_my_alert_rules/migration.sql`
- `db/sql/0838_my_alert_rules.sql`
- `db/sql/611_automation_centre.sql`
- and 5 more

## Contract and settings
Routes added to the contract: `/me/alert-rules`, `/me/alert-rules/{rule_id}`.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 17. New AR keys: 21. EN and AR counts differ, check before merge.

## Tests
- `apps/api/test/automation-centre.test.ts`
- `apps/api/test/my-alert-rules-rls.test.ts`
- `apps/api/test/my-alert-rules.test.ts`
- `apps/web/src/components/NotificationPersonalCard.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/notificationPersonal.test.tsx`
- `apps/web/src/pages/settings/AutomationCentre.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
