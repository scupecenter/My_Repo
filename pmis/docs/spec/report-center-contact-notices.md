# Report center: company-contact notices (R1-5, #852)

- **Items:** #852; must-haves m-12 (settings), m-37 (opt-in/opt-out), m-38 (template, zero figures), m-39
  (per-contact failure handling), m-40 (per-contact log), P1-16 (stakeholder + communications-plan links).
- **Migration:** 10120 (`202701021354_report_company_contact_notices`, mirror `db/sql/202701021354_report_company_contact_notices.sql`).
- **Depends on:** R1-1 (PR #3920, migration 10000) for the delivery register, the `reports.company_contacts` key and
  setter, the `report_contact_notice_failed` kind and the reports permission actions. This PR branches from main, so
  the two register tables it writes are carried as an interface copy (`CREATE TABLE IF NOT EXISTS`, identical to
  R1-1's head) — a no-op once R1-1 lands first (10000 < 10120).
- **Settings:** `reports.company_contacts` (R1-1 seed/setter): `enabled` false, `max_contacts_per_send` 20,
  `require_contact_opt_in` true, `notify_sender_summary` true, `sender_identity` system, `notice_template_ar/en`.
  The template allows only `{report_name}`, `{as_of}`, `{sender_note}`, `{sender_name}`; both `report_name` and
  `as_of` are required. The kind `report_contact_notice` joins `mail_kind_catalogue` so its mail-policy mode is settable.
- **Database:** `report_contact_notice_eligible(contact)`; `report_contact_notice_opt_in(contact, opt_in, reason)`;
  `report_contact_notice_send(report_key, schedule_id, sender_note, contact_ids, stakeholder_id,
  communication_plan_id)` → `{delivery_id, sent, failed, skipped, failures}`; `report_contact_notices_json(delivery)`;
  `report_company_contacts_json(company)`. The send writes one `contact_notice` delivery, queues each notice through
  `mail_enqueue_internal` (mail policy + hourly cap apply; a suppressed mail marks that contact failed), and writes
  one log row per contact with the snapshot + the stakeholder/plan links. `stakeholder_id` /
  `communication_plan_id` have no foreign key until J-4 (#3915) lands; the send checks them when the tables exist and
  records one plan item per send when `pmo_communication_item_save` exists.
- **Gate:** the key must be ON; the sender is the System Admin or a holder of `reports.export`. The
  `PermissionAction` enum has no `notify_contacts` value yet, so R1-1's catalogue action `reports.notify_contacts`
  cannot be checked through `app_can`/`app_has_permission` today — extending the enum (and the `RIGHT_GRANTS` rows)
  is a follow-up for the merge agent, not a blocker: the gate used here is the safe superset the system can enforce now.
- **API:** `POST /reports/contact-notices/send`, `POST /reports/contact-notices/:contactId/opt-in`,
  `GET /reports/contact-notices/deliveries/:id/contacts`, `GET /reports/contact-notices/companies/:companyId/contacts`
  (`ReportContactNoticesService` / `ReportContactNoticesController`, registered in `app.module.ts`).
- **No web UI in this PR:** the send dialog and schedule panel are R1-3's; this PR ships the picker contract
  (`GET .../companies/:companyId/contacts` + `POST send`) for that dialog to wire in.
- **Tests:** `pmis/apps/api/test/report-contact-notices.test.ts` (key-off refusal, opt-in gate, per-contact log,
  stakeholder/plan links, max per send, suppression → failed + sender summary, opt-in audit + picker, owner-only log).
- **Verified:** migration applies twice on a scratch Postgres 16 against stubs of the main-only objects; smoke checks
  passed for every case above (see the run log).
