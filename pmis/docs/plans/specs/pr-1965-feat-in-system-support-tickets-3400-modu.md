# feat: in-system support tickets (3400, module off by default)

Spec note for PR #1965, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: in-system support tickets (3400, module off by default)
- Base branch: `main`
- Size: 29 files changed, 2092 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3400_support_tickets.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/support-tickets-module (`apps/api/src/support/support-tickets.controller.ts`)
- PUT /settings/support-tickets-module (`apps/api/src/support/support-tickets.controller.ts`)
- POST /support-tickets (`apps/api/src/support/support-tickets.controller.ts`)
- GET /support-tickets (`apps/api/src/support/support-tickets.controller.ts`)
- GET /support-tickets/:id (`apps/api/src/support/support-tickets.controller.ts`)
- PUT /support-tickets/:id (`apps/api/src/support/support-tickets.controller.ts`)

## Contract paths added
- /settings/support-tickets-module
- /support-tickets
- /support-tickets/{id}

## Schema models added
- none

## Settings keys referenced
- common.save
- settings.audited

## Strings added (key names)
- en (52): title, note, category, cat_bug, cat_data_error, cat_access, cat_slow, cat_suggestion, text, screenshot, screenshot_ready, screenshot_failed, context_note, error_id, send, sent, report, crash_title, crash_note, crash_prefill, reload, page_title, tab_mine, tab_inbox, status
- ar (52): title, note, category, cat_bug, cat_data_error, cat_access, cat_slow, cat_suggestion, text, screenshot, screenshot_ready, screenshot_failed, context_note, error_id, send, sent, report, crash_title, crash_note, crash_prefill, reload, page_title, tab_mine, tab_inbox, status

## Tests added
- support tickets (3400) (`apps/api/test/support-tickets.test.ts`)
- is off by default and answers 404 while off (`apps/api/test/support-tickets.test.ts`)
- only an administrator switches it, and a reason is needed (`apps/api/test/support-tickets.test.ts`)
- submits, lists only own tickets, keeps the inbox for administrators, and runs status and reply (`apps/api/test/support-tickets.test.ts`)
- rejects a screenshot that is not an image (`apps/api/test/support-tickets.test.ts`)
- Support tickets (3400) (`apps/web/src/pages/Support.test.tsx`)
- shows the off notice while the module is off (`apps/web/src/pages/Support.test.tsx`)
- reads the register and record from the address (`apps/web/src/pages/Support.test.tsx`)
- Support tickets switch (3400) (`apps/web/src/pages/settings/SupportTicketsCard.test.tsx`)
- is off by default; switching it on asks for a reason (`apps/web/src/pages/settings/SupportTicketsCard.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3400_support_tickets/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/support/support-tickets.controller.ts`
- `apps/api/src/support/support-tickets.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/support.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/AppErrorBoundary.tsx`
- `apps/web/src/components/ReportProblem.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/clientError.ts`
- `apps/web/src/main.tsx`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Support.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SupportTicketsCard.tsx`
- `contracts/openapi.yaml`
- `db/sql/3400_support_tickets.sql`
Tests:
- `apps/api/test/support-tickets.test.ts`
- `apps/web/src/pages/Support.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/SupportTicketsCard.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-support-tickets.md`
- `docs/spec/3400-support-tickets.md`
