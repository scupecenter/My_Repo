# Spec: reports to company contacts - the m166 extras on the 1871 design

Contract 0.15.4121, migration 4121 (files and Settings options). Contract 0.15.4122, migration 4122 (weekly pack).

The m166 extras (its lineage 1113/1114/1115, then 4902/1874/1875) rebuilt onto the 1871 door-table design (migration 1871,
`report_delivery_contacts`), which carries the company-contacts switch and the sends. The setting `reports.company_contacts`
keeps 1871's shape (`enabled` is the one switch) and gains the extra keys with their m166 defaults; 1871's simple switch
(`admin_set_reports_company_contacts`) is patched in place to preserve the extra keys when it flips `enabled`.

## Decisions
- Every send to contacts is logged on the 1871 door table: one `report_deliveries` row and one `report_delivery_contacts`
  row per contact, with the address as it was when queued. One log shows the Report Center notices and the contact sends.
- Generic by report code, `company_score` wired first; `weekly_pack` joins the catalogue in 4122 (off until a System Admin
  lists it; the pack is project-wide, not specific to the company, and the Settings label says so).
- Rights: Contractors module view and edit, or System Admin. The weekly pack also needs the dashboard export right (the pack
  is built with the sender's own rights). Preview shows the exact subject, text, file and addresses; sending needs an
  explicit confirm. The switch is off by default and is a guarded setting.
- Recipients are only the active contacts of that company with an email. No typed addresses.
- The mail policy stays the second lock: kind `report_company_contact` always counts as external.
- Version source: `report_contacts_json()` reports `settings_etag('reports.company_contacts')` as its `version`, so the
  simple switch and the full card share one If-Match counter.

## Files (4121)
- Any file type from a closed catalogue, as Settings options, off by default: allowed types, size cap (100 to 10240 KB),
  sender upload, executables (a separate switch, off), text form (on).
- Generated PDF for the company score; generated PDF/xlsx for the weekly pack; sender upload for any allowed type.
  One file per mail, stored in `mail_attachments` (no application grant; the worker reads `mail_attachment_of()`), kept
  only for a mail that is really queued, deleted with its mail.
- Checks in the database at send time and again in the preview: the switch, the name, the size, the type list, an
  executable extension anywhere in the name unless executables are on, and the first bytes against the type.

## Weekly pack (4122)
- Catalogue change only: no table, role, row-level rule or grant changes.
- Forms: text, PDF and xlsx (the same file as the export). Sender upload works as for any report. The text form is a notice without figures by default (the report name and the as-of time); the setting `figures_in_body` (migration 4125, off by default) puts the score figures back in the mail body. The send and the preview file are export actions (the export lock applies); the preview file answers with the sanitized download headers (nosniff).
- The send button sits next to the company score send button on the company score card.

Migration 4123 carries the original m166 lines that 4121/4122 had to adapt for 1871 (the default setting row, the table grant, the text form of the send door with the 1871 logging, and the function grants), verbatim where safe; `docs/plans/specs/report-company-contacts.md` is the original m166 spec.
