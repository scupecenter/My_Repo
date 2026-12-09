# M5: the Mail section (migration 2200)

Status (checked against main 2026-12-09): 9 of 9 points executed, 0 open.


Spec note for PR #1917, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M5: the Mail section (migration 2200)
- Base branch: `main`
- Size: 36 files changed, 5225 insertions(+), 375 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2200_mail_section.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /module (`apps/api/src/mailbox/mailbox.controller.ts`)
- PUT /module (`apps/api/src/mailbox/mailbox.controller.ts`)
- GET /account (`apps/api/src/mailbox/mailbox.controller.ts`)
- PUT /account (`apps/api/src/mailbox/mailbox.controller.ts`)
- DELETE /account (`apps/api/src/mailbox/mailbox.controller.ts`)
- POST /sync (`apps/api/src/mailbox/mailbox.controller.ts`)
- GET /messages (`apps/api/src/mailbox/mailbox.controller.ts`)
- GET /messages/:id (`apps/api/src/mailbox/mailbox.controller.ts`)
- POST /messages/:id/read (`apps/api/src/mailbox/mailbox.controller.ts`)
- POST /send (`apps/api/src/mailbox/mailbox.controller.ts`)
- GET /sync-log (`apps/api/src/mailbox/mailbox.controller.ts`)
- GET /shared (`apps/api/src/mailbox/mailbox.controller.ts`)
- PUT /shared (`apps/api/src/mailbox/mailbox.controller.ts`)
- GET /shared/:id/items (`apps/api/src/mailbox/mailbox.controller.ts`)
- POST /shared/:id/items (`apps/api/src/mailbox/mailbox.controller.ts`)
- POST /shared/items/:id/claim (`apps/api/src/mailbox/mailbox.controller.ts`)
- POST /shared/items/:id/done (`apps/api/src/mailbox/mailbox.controller.ts`)

## Contract paths added
- /mailbox/module
- /mailbox/account
- /mailbox/sync
- /mailbox/messages
- /mailbox/messages/{id}
- /mailbox/messages/{id}/read
- /mailbox/send
- /mailbox/sync-log
- /mailbox/shared
- /mailbox/shared/{id}/items
- /mailbox/shared/items/{id}/claim
- /mailbox/shared/items/{id}/done

## Schema models added
- none

## Settings keys referenced
- mailbox.reason
- mailbox.off
- mailbox.disconnect
- mailbox.connected
- mailbox.provider
- mailbox.provider_graph
- mailbox.provider_ews
- mailbox.provider_imap
- mailbox.address
- mailbox.username
- mailbox.reconnect
- mailbox.connect

## Strings added (key names)
- en (196): incidents, mail, link_failed, expand, step_role, step_role_note, step_profile, step_profile_note, step_scope, step_scope_note, step_result, step_result_note, pick_person, pick_module, any_region, section_sla_scope-flags, tab_mail, section_mail_mailbox, section_mail_module, section_mail_shared, csv, note, pdf, note_hint, drill
- ar (196): incidents, mail, link_failed, expand, step_role, step_role_note, step_profile, step_profile_note, step_scope, step_scope_note, step_result, step_result_note, pick_person, pick_module, any_region, section_sla_scope-flags, tab_mail, section_mail_mailbox, section_mail_module, section_mail_shared, csv, note, pdf, note_hint, drill

## Tests added
- mail module (2200) (`apps/api/test/mail-module.test.ts`)
- is off by default, the doors refuse, and the switch needs reason, step-up and version (`apps/api/test/mail-module.test.ts`)
- needs the step-up, then validates the account fields (`apps/api/test/mail-module.test.ts`)
- refuses a user who is not an admin (`apps/api/test/mail-module.test.ts`)
- Mail (`apps/web/src/pages/mail/MailPage.test.tsx`)
- lists the inbox of the connected mailbox and opens a mail (`apps/web/src/pages/mail/MailPage.test.tsx`)
- sends a composed mail (`apps/web/src/pages/mail/MailPage.test.tsx`)
- claims a shared-inbox item once (`apps/web/src/pages/mail/MailPage.test.tsx`)
- Mail settings (`apps/web/src/pages/settings/MailSettings.test.tsx`)
- turns the module off with a reason (`apps/web/src/pages/settings/MailSettings.test.tsx`)
- connects a mailbox and shows it (`apps/web/src/pages/settings/MailSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2200_mail_section/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/mailbox/mailbox.controller.ts`
- `apps/api/src/mailbox/mailbox.service.ts`
- `apps/api/src/mailbox/providers.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/mailbox.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.mailbox.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/mail/MailPage.tsx`
- `apps/web/src/pages/settings/MailSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/2200_mail_section.sql`
Tests:
- `apps/api/test/mail-module.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/mail/MailPage.test.tsx`
- `apps/web/src/pages/settings/MailSettings.test.tsx`
- `apps/web/src/pages/settingsRedirects.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-mail-section.md`
- `docs/spec/2200-mail-section.md`


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Migration 2200_mail_section with db/sql mirror | apps/api/prisma/migrations/2200_mail_section |
| 2 | Mailbox API: module on/off, account get/put/delete, sync, messages list/get/read, send, sync-log (11 routes) | apps/api/src/mailbox/mailbox.controller.ts routes module, account, sync, messages, messages/:id, read, send, sync-log; openapi /mailbox/* |
| 3 | Shared inbox API: list, put, items list/post, claim, done | mailbox.controller.ts shared routes; openapi /mailbox/shared* |
| 4 | Providers: Graph per-user OAuth, on-prem EWS, on-prem IMAP | apps/api/src/mailbox/providers.ts header |
| 5 | Module is off by default; the switch needs reason, step-up and version; admin only | apps/api/test/mail-module.test.ts |
| 6 | Permission catalogue entry mail.self; nav item Mail | permissions/catalogue.ts line 32; components/navItems.ts line 8 |
| 7 | Web: MailPage (inbox, open, compose and send, shared claim), MailSettings (module off with reason, connect mailbox), api/mailbox.ts, mock handlers | pages/mail/MailPage.tsx and test; pages/settings/MailSettings.tsx and test; api/mailbox.ts; mocks/handlers.mailbox.ts |
| 8 | 196 EN and 196 AR strings; settings where-used entries; nav layout tests | i18n files; pages/settings/settingsWhereUsed.ts; navLayout tests listed in the PR |
| 9 | Docs: docs/spec/2200-mail-section.md and changelog fragment | both files exist on main |
