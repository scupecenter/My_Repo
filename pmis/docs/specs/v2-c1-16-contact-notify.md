# C1-16 — Contact notification additions: sender summary + test send (migration 10323)

Combined proposal v2, wave 0. Depends on R1-5 (company-contact
notifications); builds against its contract: notices are notice-only
(report name + as-of time + sender note, no figures, no file) through the
same mail policy, and the key `reports.company_contacts`
(`{"enabled": false}`) gates sending.

## Items covered

- Sender summary after notifying contacts ("sent to 3 contacts, failed 1").
- Test send to one contact before bulk send.

## Database (migration 10323)

- Settings key `reports.contact_notify` with guarded triggers, a strict
  write door (`admin_set_report_contact_notify`, System Admin + reason +
  If-Match + audit) and a lenient reader. Defaults:
  `notify_sender_summary` true, `test_send_enabled` true. The read door
  merges `reports.company_contacts` (for `enabled` and for the two switches
  when R1-5 puts them there) over this key, so the merge is a key move.
- `report_delivery_contacts` (R1-5's per-contact ledger, created here so
  the summary has something to read): one row per contact per delivery,
  address as sent, status pending/sent/failed/test, error (300 chars max),
  company/contact names as snapshots. `delivery_id` has no foreign key
  until `report_deliveries` (R1-5) lands.
- `report_contact_notice_summaries` (one summary notification per
  delivery — dedupe).
- Doors: `report_contact_notice_summary` (counts + failed contacts with
  reasons; test rows never counted; sender only),
  `report_contact_notice_summary_notify` (one in-app notification kind
  `report_contact_notice_summary` to the sender; skipped when the switch
  is off),
  `report_contact_test_send_prepare` (refuses when the key is off or the
  test switch is off; needs `reports.notify_contacts`; contact must be
  active with an email; inserts the pending test row),
  `report_contact_row_set` (finalise a row as sent/failed),
  `report_contact_failed_list` (the retry list).

## API (`pmis/apps/api/src/reports/report-contact-notify.*`)

- `GET/PUT /reports/contact-notify/settings` (If-Match).
- `POST /reports/contact-notify/:reportKey/test-send` — queues the real
  notice to one contact through the normal mail path (`MailService`,
  kind `report.contact_notice_test`, deduped per test row) and records the
  outcome; the preview text is rendered by the pure module
  `report-contact-notice.ts` (Arabic/English, Libya time).
- `GET /reports/contact-notify/deliveries/:deliveryId/summary`,
  `POST …/summary/notify`, `GET …/failed`,
  `POST …/retry-failed` (re-queues mail to the failed contacts only).
- Permissions: `reports.notify_contacts` added to the `reports` module in
  `permissions/catalogue.ts`, and to the `PermissionAction` enum (guarded).
  Notification kinds `report_contact_notice_summary` and
  `report_contact_notice_failed` added to `notifications.service.ts` KINDS
  (the failure kind is used by the R1-5 bulk path).

## Web

- `src/api/reportContactNotify.ts` (react-query hooks),
  `src/components/ReportContactNotify.tsx` (summary card with failed
  contacts + retry button, test-send section) + test.

## Tests

- `pmis/apps/api/test/report-contact-notify.test.ts`: pure notice
  rendering (notice-only, test marker, Libya time, summary line) + HTTP
  (settings defaults, test send refused while the key is off, summary
  counts excluding test rows, notify once then "already notified", failed
  list, 404 on an unknown delivery).

## Notes / integration points

- The R1-5 bulk send writes the `report_delivery_contacts` rows and then
  calls `POST …/summary/notify`; this PR does not send bulk mail itself.
- A test send while the key is off is refused with 403 (action_forbidden),
  exactly as the R1-5 contract requires.
- Data-reset KEEP registration for the two new tables rides with R1-1's
  reset-list update (same family as saved views).
- OpenAPI entries ride with the schema-regeneration PR (#3817, held last);
  the endpoint contract is this document.
