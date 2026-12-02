# 3400 Support tickets

Migration 3400 (prisma 3401), contract 0.15.3400. The module is OFF by default and completes no stage.

## What it does
- Register `support_tickets` on the register engine (not listed in the hub). Category: bug, data_error, access, slow, suggestion. Free text. Optional screenshot.
- Captured by the system: page URL, register key and record id (from the address), user and role, browser, time, client error id.
- Status: open, in_progress, done, rejected, with an admin reply. Rejecting needs a reply.
- Each ticket gets a Messaging thread with the recipient group. New tickets notify the recipients (`support_ticket_new`); status or reply notifies the reporter (`support_ticket_update`).
- Setting `support_tickets.module` = `{enabled, group_id}`. `group_id` null means the System Admins. Any existing group may be chosen; no table is added.

## Access (owner decision needed before merge)
- No new permission key. Every signed-in user submits and reads only their own tickets.
- The inbox, the status and the reply are for System Admins and the all-regions Settings delegate.
- Every route answers 404 while the module is off.

## Screenshot
- Choice A (built): the web client downsizes the image to JPEG; the API accepts JPEG or PNG up to 600 KB and stores a data URL in the record. No new table, no grant change.
- Alternative B: a table `support_ticket_files` with its own RLS. Not built.

## Routes
- GET/PUT `/settings/support-tickets-module`
- POST/GET `/support-tickets` (multipart for POST), GET/PUT `/support-tickets/:id`

## Web
- Topbar "Report a problem" button; the error boundary offers a prefilled report with the error id.
- `/support`: My reports, plus an Inbox tab for administrators. Settings > Policies card for the switch and the group. English and Arabic. Works on a phone.

## Tests
- API: `apps/api/test/support-tickets.test.ts`. Web: `Support.test.tsx`, `SupportTicketsCard.test.tsx`, i18n suites.
