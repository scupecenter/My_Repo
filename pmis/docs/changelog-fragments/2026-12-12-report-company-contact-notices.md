## 2026-12-12 (ReportCompanyContactNotices): notify saved company contacts about a report (R1-5, #852)

**Feature.** A notice-only report notice to company contacts: the report name + as-of time + sender note, no figures,
no file. `POST /reports/contact-notices/send` records one delivery (`contact_notice`) and one log row per contact, with
the company + contact + address as they were at send time; one failure never drops the rest, and a failure summary
goes to the sender (`report_contact_notice_failed`). Per-contact opt-in / opt-out is stored on `company_contacts` and
respected (`POST /reports/contact-notices/:contactId/opt-in`); `require_contact_opt_in` is true by default. The notice
links to the stakeholder register and the communications plan (`stakeholder_id`, `communication_plan_id` on the log
rows; one plan item per send when J-4 lands). The key `reports.company_contacts` stays OFF by default (R1-1 seed and
setter); the picker list is `GET /reports/contact-notices/companies/:companyId/contacts`, the log is
`GET /reports/contact-notices/deliveries/:id/contacts`. Migration 10120; the delivery-register tables are an interface
copy of R1-1 (PR #3920, migration 10000) so this PR applies on main alone. No web UI yet: the send dialog is R1-3's.
