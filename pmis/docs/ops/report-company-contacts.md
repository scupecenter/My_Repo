# Reports to company contacts (m166, migration 1113, contract 0.15.1113)

A user with the right can send the text of a report to a company's own contacts (the contacts on the company page) by mail.

- Switch: Settings > Alerts > Mail > "Reports to company contacts". Off by default. System Admin only; saving needs a reason and step-up, and the change is audited by the database. While off, the API answers 409 `feature_off` and no button is shown.
- Reports: a list of report codes in the same setting. Wired now: `company_score` (company score and performance). The mechanism is generic by report code; a new report is one builder in the API and one code in `report_contact_catalogue()`. The weekly pack is project-wide and is not wired to external contacts.
- Who may send: the Contractors module view and edit grants, or System Admin. No closer "company" module exists in the Matrix.
- Flow: pick contacts (active, with an email, belonging to that company) > preview shows the exact subject, text and addresses > Send now. The send needs `confirm: true`; a foreign, inactive or typed-in address, or a report not in the list, is refused and nothing is sent.
- Content: plain text only. The mail door carries a subject and a body and no attachment. The score text has the company name, the as-of date, the total and the factor values. It has no adjustment reasons, costs or flows.
- Mail policy: kind `report_company_contact` is listed in Settings > Mail. Its recipients always count as outside addresses, so the policy must be internal plus external for this kind, otherwise the mail is suppressed with `external_not_allowed`. The result of each recipient is shown after sending.
- Audit: one row per recipient, `report_company_contact_send`; the setting change is `report_contacts_update`.
- Rollout: Applies to: one setting, one mail kind, five endpoints, a Settings section and a button on the company score card. Not applicable: PDF attachment (the mail door has none), weekly pack (project-wide), per-report rights (one shared right). No permission seeded; no change to the Matrix.

## Files on the mail (m166 part 2, migration 1114, contract 0.15.1114)
- Settings (same section, off by default): `text_enabled` (the summary in the mail, on), `attachments_enabled` (off), `allowed_types` (default pdf), `allow_upload` (the sender adds a file of their own, off), `allow_executables` (off) and `max_attachment_kb` (5120; 100 to 10240).
- Types come from a closed catalogue: pdf, doc, docx, xls, xlsx, ppt, pptx, csv, txt, png, jpg, zip, and a separate executable group (exe, msi, bat, cmd, sh, jar, js, ps1) that can be listed only while `allow_executables` is on.
- Checks, in the database at send time and again in the preview: the switch, the file name, the size, the type list, an executable extension anywhere in the name (`invoice.exe.pdf`) unless executables are on, and the first bytes of the file against its type.
- One file per mail, stored in `mail_attachments` (no grant for the application role; the mail worker reads it through `mail_attachment_of()`), kept only for a mail that is really queued and deleted with its mail by the purge.
- Generated files: the company score as a PDF (needs the PDF engine on the server). Uploaded file: multipart `file` in the send dialog, with the text summary as the mail body.
- Audit: the send row names the format, the file source (`generated` or `upload`), the file name and size.

## Weekly pack (m166 part 3, migration 1115, contract 0.15.1115)
- Settings > Reports to company contacts lists a new report, "Executive weekly pack (project-wide)". It is off until an admin ticks it (reason, step-up, audited).
- The pack holds project-wide figures, not only the company's. Anyone who gets it sees the whole project's headline figures.
- The sender needs the Contractors view and edit rights and the dashboard export right. Forms: text summary, PDF, xlsx (attachments must be on, and the type allowed).
- The send button sits next to the company score send button. Rollback: untick the report in Settings.
