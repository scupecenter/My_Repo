# One inbox pattern: preview pane in the inbox, approvals on the same shell

Spec note for PR #1163, extracted from the diff against its base branch (`feat/my-work-bulk`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: One inbox pattern: preview pane in the inbox, approvals on the same shell
- Base branch: `feat/my-work-bulk`
- Size: 28 files changed, 576 insertions(+), 22 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0945_inbox_triage_options.sql, 1048_inbox_pattern.sql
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
- ips.title
- ips.note
- ips.preview
- ips.auto_select
- ips.tasks
- ips.requests
- tstd.settings_updated
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (4): section_screens_inbox-pattern, preview, preview_select, preview_no_body
- ar (4): section_screens_inbox-pattern, preview, preview_select, preview_no_body

## Tests added
- the inbox pattern follows its settings (${c.locale}, ${c.w}px) (`apps/web/e2e/inbox-pattern.spec.ts`)
- Inbox pattern (`apps/web/src/pages/inboxPattern.test.tsx`)
- selecting a notification shows its preview with the quick actions (`apps/web/src/pages/inboxPattern.test.tsx`)
- My Work shows the preview pane only when Settings turns it on (`apps/web/src/pages/inboxPattern.test.tsx`)
- Settings turns the preview and the automatic selection on or off, with a reason (`apps/web/src/pages/inboxPattern.test.tsx`)
- inbox pattern: a click on a request shows its preview with the same Approve and Reject (`apps/web/src/pages/profile.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1048_inbox_pattern/migration.sql`
- `apps/web/src/api/inboxPattern.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/InboxShell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/Inbox.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/settings/InboxPatternSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/0945_inbox_triage_options.sql`
- `db/sql/1048_inbox_pattern.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/inbox-pattern.spec.ts`
- `apps/web/src/pages/inboxPattern.test.tsx`
- `apps/web/src/pages/profile.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-inbox-pattern.md`
- `docs/customer/README.md`
- `docs/customer/inbox-pattern.md`
- `docs/reference/relations-map.md`
