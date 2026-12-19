# Spec: reports to company contacts (m166)

Contract 0.15.1873, migration 1873.

## Decisions
- Text summary by mail (no PDF, no attachment): the mail door carries subject and body only.
- Generic by report code, `company_score` wired first. The weekly pack is not wired because it is project-wide.
- Rights: Contractors module view and edit, or System Admin. Preview shows the exact text and the addresses; sending needs an explicit confirm. The switch is off by default and is a guarded setting.
- Recipients are only the active contacts of that company with an email. No typed addresses.
- The mail policy stays the second lock: the kind always counts as external.

## Part 2: files (migration 1874)
- Any file type from a closed catalogue, as Settings options, off by default: allowed types, size cap (100 to 10240 KB), sender upload, executables (separate switch, off).
- Generated PDF for the company score; sender upload for any allowed type. One file per mail.
- New outbound channel only: no change to any role, row-level rule or grant. The new table has no application grant.

## Part 3: weekly pack (migration 1875)
- `weekly_pack` joins the report catalogue. Off by default: it is allowed only when a System Admin lists it in Settings.
- Forms: text (headline figures), PDF and xlsx (the same file as the export). Sender upload works as for any report.
- Wired to external contacts, default off, with PDF and xlsx forms.
- Needs the Contractors view and edit rights as before, plus the dashboard export right (the pack is built with the sender's own rights).
- The pack is project-wide, not specific to the company; the Settings label says so.
- Send button next to the company score send button on the company score card.
- Catalogue change only: no table, role, row-level rule or grant changes.

## Next
- None planned for m166.
