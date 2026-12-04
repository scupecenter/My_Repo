# Reports to company contacts: files and the weekly pack (m166 extras on 1871, migrations 4121 and 4122, contracts 0.15.4121 and 0.15.4122)

The base (switch, door table, notices) is migration 1871; see docs/customer/report-company-contacts.md. This page is the extras.

- Settings (Settings > Alerts > Mail > "Reports to company contacts", all off by default): `text_enabled` (the summary in the mail, on),
  `attachments_enabled` (off), `allowed_types` (default pdf), `allow_upload` (the sender adds a file of their own, off),
  `allow_executables` (off) and `max_attachment_kb` (5120; 100 to 10240). The same card edits the reports list.
- Types come from a closed catalogue: pdf, doc, docx, xls, xlsx, ppt, pptx, csv, txt, png, jpg, zip, and a separate executable group
  (exe, msi, bat, cmd, sh, jar, js, ps1) that can be listed only while `allow_executables` is on.
- Checks, in the database at send time and again in the preview: the switch, the file name, the size, the type list, an executable
  extension anywhere in the name (`invoice.exe.pdf`) unless executables are on, and the first bytes of the file against its type.
- One file per mail, stored in `mail_attachments` (no grant for the application role; the mail worker reads it through
  `mail_attachment_of()`), kept only for a mail that is really queued and deleted with its mail by the purge.
- Generated files: the company score as a PDF (needs the PDF engine on the server); the weekly pack as PDF or xlsx.
  Uploaded file: multipart `file` in the send dialog, with the text summary as the mail body.
- Weekly pack: the Settings card lists "Executive weekly pack (project-wide)". Off until an admin ticks it (reason, step-up, audited).
  The pack holds project-wide figures, not only the company's. The sender needs the Contractors view and edit rights and the
  dashboard export right. Rollback: untick the report in Settings.
- Audit: the send row names the format, the file source (`generated` or `upload`), the file name and size, and the 1871 delivery id.
- The 1871 door table logs every send: `report_deliveries` plus one `report_delivery_contacts` row per contact, so the delivery log
  screen shows these sends next to the Report Center notices.
