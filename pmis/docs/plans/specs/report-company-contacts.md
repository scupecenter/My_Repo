# Spec: reports to company contacts (m166)

Contract 0.15.3012, migration 3012.

## Decisions
- Text summary by mail (no PDF, no attachment): the mail door carries subject and body only.
- Generic by report code, `company_score` wired first. The weekly pack is not wired because it is project-wide.
- Rights: Contractors module view and edit, or System Admin. Preview shows the exact text and the addresses; sending needs an explicit confirm. The switch is off by default and is a guarded setting.
- Recipients are only the active contacts of that company with an email. No typed addresses.
- The mail policy stays the second lock: the kind always counts as external.

## Part 2: files (migration 3013)
- Any file type from a closed catalogue, as Settings options, off by default: allowed types, size cap (100 to 10240 KB), sender upload, executables (separate switch, off).
- Generated PDF for the company score; sender upload for any allowed type. One file per mail.
- New outbound channel only: no change to any role, row-level rule or grant. The new table has no application grant.

## Next
- Weekly pack wired to external contacts, defaults off (stacked PR, migration 1115), with PDF and xlsx forms.
