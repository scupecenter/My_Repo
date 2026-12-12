# Automation builder: notify, set_field and propose_version adapters

Spec note for PR #1272, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Automation builder: notify, set_field and propose_version adapters
- Base branch: `main`
- Size: 50 files changed, 4638 insertions(+), 257 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1169_automation_adapters.sql, 1170_automation_rules.sql, 838_my_alert_rules.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /me/alert-rules (`apps/api/src/notifications/notification-personal.controller.ts`)
- POST /me/alert-rules (`apps/api/src/notifications/notification-personal.controller.ts`)
- PUT /me/alert-rules/:id (`apps/api/src/notifications/notification-personal.controller.ts`)
- GET /settings/automation-rules (`apps/api/src/settings/automation-rules.controller.ts`)
- POST /settings/automation-rules (`apps/api/src/settings/automation-rules.controller.ts`)
- PUT /settings/automation-rules/:id (`apps/api/src/settings/automation-rules.controller.ts`)
- DELETE /settings/automation-rules/:id (`apps/api/src/settings/automation-rules.controller.ts`)
- GET /settings/automation-rules/:id/log (`apps/api/src/settings/automation-rules.controller.ts`)
- POST /settings/automation-rules/preview (`apps/api/src/settings/automation-rules.controller.ts`)

## Contract paths added
- /me/alert-rules
- /me/alert-rules/{rule_id}
- /settings/automation-rules
- /settings/automation-rules/preview
- /settings/automation-rules/{rule_id}
- /settings/automation-rules/{rule_id}/log

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (74): section_workflow_automation, t_a_record_of_yours_has_been_idle, title, note, off, none, all_registers, label, register, states, days, add, state_entry, state_in_review, state_in_approval, days_n_one, days_n_other, org_cap, noRules, recordFilter, intro, new, empty, lastRun, never
- ar (78): section_workflow_automation, t_a_record_of_yours_has_been_idle, title, note, off, none, all_registers, label, register, states, days, add, state_entry, state_in_review, state_in_approval, days_n_zero, days_n_one, days_n_two, days_n_few, days_n_many, days_n_other, org_cap, noRules, recordFilter, intro

## Tests added
- fillTemplate (`apps/api/test/automation-adapters.test.ts`)
- fills fields of the record and leaves a missing one empty (`apps/api/test/automation-adapters.test.ts`)
- notify (`apps/api/test/automation-adapters.test.ts`)
- validates the recipient, title and text (`apps/api/test/automation-adapters.test.ts`)
- plans a filled notice and applies it through automation_notify (`apps/api/test/automation-adapters.test.ts`)
- set_field (`apps/api/test/automation-adapters.test.ts`)
- plans nothing when the field already holds a value (`apps/api/test/automation-adapters.test.ts`)
- rejects a bad field code and an empty value (`apps/api/test/automation-adapters.test.ts`)
- fills an empty field, and a refused fill is an error the runner logs (`apps/api/test/automation-adapters.test.ts`)
- propose_version (`apps/api/test/automation-adapters.test.ts`)
- needs the id of a link trigger (`apps/api/test/automation-adapters.test.ts`)
- proposes for the record of the event (`apps/api/test/automation-adapters.test.ts`)
- with the runner (`apps/api/test/automation-adapters.test.ts`)
- a dry run calls the database never and shows the three sentences (`apps/api/test/automation-adapters.test.ts`)
- a live run applies all three, and a failing one does not stop the next (`apps/api/test/automation-adapters.test.ts`)
- automation rule SQL doors, migration 1170 (`apps/api/test/automation-rules-db.test.ts`)
- refuses a non-admin and leaves configuration untouched (`apps/api/test/automation-rules-db.test.ts`)
- creates, updates with version control, logs a dry run and retires without losing the journal (`apps/api/test/automation-rules-db.test.ts`)
- prepare and run (`apps/api/test/automation-rules.test.ts`)
- prepare is null when no rule applies and run is then a no-op (`apps/api/test/automation-rules.test.ts`)
- captures the record before the write when a rule applies (`apps/api/test/automation-rules.test.ts`)
- runs a matched rule after the write: the effect through the function, the entry in the log (`apps/api/test/automation-rules.test.ts`)
- writes nothing and applies nothing when the clauses do not hold (`apps/api/test/automation-rules.test.ts`)
- rolls back a preparation failure and leaves the save usable (`apps/api/test/automation-rules.test.ts`)
- rolls back a failed log insert to the run savepoint (`apps/api/test/automation-rules.test.ts`)
- a failing run never fails the save (`apps/api/test/automation-rules.test.ts`)
- preview (`apps/api/test/automation-rules.test.ts`)
- counts every match and runs the full dry run on the first 20 only (`apps/api/test/automation-rules.test.ts`)
- logs the dry run of a saved rule, marked as such (`apps/api/test/automation-rules.test.ts`)
- settings doors (`apps/api/test/automation-rules.test.ts`)
- refuses a non-admin before touching the database (`apps/api/test/automation-rules.test.ts`)
- rejects a save without a reason or with a bad action kind (`apps/api/test/automation-rules.test.ts`)
- automation rule runner (`apps/api/test/automation-runner.test.ts`)
- evaluates clauses on the record after the change (`apps/api/test/automation-runner.test.ts`)
- a dry run applies nothing and logs what would happen (`apps/api/test/automation-runner.test.ts`)
- a live run applies, and a failing effect is logged without stopping the event (`apps/api/test/automation-runner.test.ts`)
- skips disabled rules, other registers, other events and unmatched conditions, and logs nothing for them (`apps/api/test/automation-runner.test.ts`)
- reports an action that has no adapter yet, and caps the effects of one event (`apps/api/test/automation-runner.test.ts`)
- personal alert rules (`apps/api/test/my-alert-rules.test.ts`)
- creates, lists only the own rules, switches one off with If-Match and rejects bad input (`apps/api/test/my-alert-rules.test.ts`)
- and 8 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0838_my_alert_rules/migration.sql`
- `apps/api/prisma/migrations/1169_automation_adapters/migration.sql`
- `apps/api/prisma/migrations/1170_automation_rules/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/automation/automation-action.ts`
- `apps/api/src/automation/automation-adapters.ts`
- `apps/api/src/automation/automation-db.ts`
- `apps/api/src/automation/automation-runner.ts`
- `apps/api/src/automation/automation.service.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/notifications/notification-personal.controller.ts`
- `apps/api/src/notifications/notification-personal.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/settings/automation-rules.controller.ts`
- `apps/api/src/settings/automation-rules.service.ts`
- `apps/web/src/api/notificationPersonal.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/components/MyAlertRules.tsx`
- `apps/web/src/components/NotificationPersonalCard.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/notificationTitle.ts`
- `apps/web/src/mocks/handlers.automationRules.ts`
- `apps/web/src/mocks/handlers.profile.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/AutomationRules.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1169_automation_adapters.sql`
- `db/sql/1170_automation_rules.sql`
- `db/sql/838_my_alert_rules.sql`
Tests:
- `apps/api/test/automation-adapters.test.ts`
- `apps/api/test/automation-rules-db.test.ts`
- `apps/api/test/automation-rules.test.ts`
- `apps/api/test/automation-runner.test.ts`
- `apps/api/test/my-alert-rules.test.ts`
- `apps/web/src/components/NotificationPersonalCard.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/notificationPersonal.test.tsx`
- `apps/web/src/pages/settings/AutomationRules.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-my-alert-rules.md`
- `docs/customer/README.md`
- `docs/customer/my-alert-rules.md`
- `docs/ops/data-reset.md`
