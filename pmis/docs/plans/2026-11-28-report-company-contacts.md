# Report Center step 7: notice to company contacts

Status: built, draft. Contract 0.15.8404, db/sql 8404 (prisma 8404). Depends on the company contacts (K3) and the Report Center chain.

## Decision
Owner request (relayed): reports may reach company contacts, but nothing external is sent unless the switch is on. The switch is OFF by default.

## Design
- Setting `reports.company_contacts` {enabled}. Changed by `admin_set_reports_company_contacts` with a reason and version (audited, guarded key).
- `report_company_require_on()` is the one gate. `report_company_prepare` and `report_company_delivery_send` call it, so a direct API call cannot bypass the screen.
- Table `report_delivery_contacts` (RLS, KEEP in `data_reset_plan()`, `pmis_reset_owner` grant). Schedules get `contact_ids`.
- The mail is a notice only (mail has no attachments; contacts have no sign-in). Kind `report_ready`, sent with `mail.sendToAddress` (the 20 per actor and hour limit applies).
- Schedule run: contacts are sent in a savepoint; a failure or OFF is written to `last_error`, the user recipients are not affected.

## Not in scope
Attachments, links, sign-in for contacts, any automatic enabling.

## Tests
Web: picker and switch tests. API: `report-company-contacts.test.ts`. Playwright: `reportCompanyContacts.spec.ts` (EN and AR).

## Step 7b: a file on the notice (contract 0.15.8405, db/sql 8405)
Status: built, draft. Reason: the first build sent text only. A contact can now also get the report as a PDF, or a file the sender uploads, as far as Settings allows.
- Setting `reports.company_contacts` gains `text_enabled` (on), `attachments_enabled` (OFF), `allowed_types` (default pdf), `allow_upload` (off), `allow_executables` (off), `max_attachment_kb` (5120, range 100 to 10240). The save is `admin_save_reports_company_contacts` (System Admin only, reason, step-up, If-Match, audit `reports_company_contacts_update`); it replaces `admin_set_reports_company_contacts`.
- `report_contact_file_types()` is the closed catalogue; `report_contact_file_check()` checks the name, type, size and first bytes, and the database checks again when the file is stored.
- Table `mail_attachments` (KEEP in `data_reset_plan()`, no direct rights for the application role). The file is stored only for a queued mail, by `report_company_mail_result`; the SMTP sender builds multipart/mixed from `mail_attachment_of`, for the kind `report_company_contact` only.
- Mail kind `report_company_contact` (in `mail_kind_catalogue`). Its recipient is always an outside address, so the mail leaves only when the Mail policy sets this kind to internal_external; otherwise it is logged as skipped.
- Right to send: view and edit of Contractors, or System Admin (`report_company_may_send`). Routes: `GET /reports/company-contacts/options`, `POST /reports/{key}/send-contacts` (format text, pdf or upload; multipart for upload), `.../preview`, `.../preview-file`.
- Screens: the send dialog shows the format choice and the exact mail (subject, text, addresses, file, PDF frame) before the second click sends it; Settings > Data > Reports holds the options form.
- Tests: API `report-company-contacts.test.ts`, `smtp-attachment.test.ts`; web picker and settings tests.
