# Spec: reports to company contacts (8404, 8405, 8408, 8409)

## Goal
A report reaches the saved contacts of a company by mail, behind a switch that is OFF by default, without exposing figures or other companies.

## Setting `reports.company_contacts`
`enabled` (false), `text_enabled` (true), `attachments_enabled` (false), `allowed_types` (["pdf"]), `allow_upload` (false), `allow_executables` (false), `max_attachment_kb` (5120), `reports` (null = every report, 8408), `figures_in_text` (false, 8409). Read by `reports_company_contacts_json()`; saved by `admin_save_reports_company_contacts` (System Admin, reason, step-up, If-Match, audited; unknown keys, bad values and stale versions refused).

## API
- `GET /settings/reports/company-contacts`, `PUT /settings/reports/company-contacts` (System Admin).
- `GET /reports/company-contacts/options?party_id=`: what the send form offers for one company (contacts of that company only); needs the right to send, empty while OFF.
- `POST /reports/:key/send-contacts/preview`: the exact subject, text, addresses and file of a send. Sends nothing.
- `POST /reports/:key/send-contacts/preview-file`: the generated PDF a send would attach.
- `POST /reports/:key/send-contacts`: sends and logs. JSON, or multipart with `payload` and `file` for an upload. The body is strict: `contact_ids` (1 to 20 uuid), `note`, `format` (text, pdf, upload) and the report parameters only; a typed-in address is refused.
- `GET /reports/deliveries`, `GET /reports/deliveries/:id/snapshot`: the log and the saved run.

## Rules
1. While the switch is OFF every send route refuses 403 before the report runs; the database enforces the same.
2. The sender needs the Contractors view and edit grants, or System Admin; the database checks again at send.
3. Contacts must be active, with an email, of an active company; anything else is 422 and nothing is queued.
4. A report outside the allowed list is 422 (path `/report`); the database checks again at send.
5. The notice text holds no figures and no link. With `figures_in_text` ON, a notice for the company ranking report (`contractor_ranking`, source `company_score`) adds the score lines of the contact's own company only: total, band and the factor values, no rank and no other company's row. A company with no row gets the plain notice.
6. The mail kind `report_company_contact` always counts its recipients as external; the Mail policy can hold the mail back (logged as skipped).
7. Files follow the closed type catalogue, the size limit and the executable rule, checked in the database at send time and again in the preview; one file per mail, kept only for a queued mail.
8. Every send saves a snapshot of the run with its as-of time and logs each contact with the address used and the result; every setting change is audited.
