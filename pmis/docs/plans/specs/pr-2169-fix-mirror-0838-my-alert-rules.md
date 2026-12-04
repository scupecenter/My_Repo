# PR 2169: feat(settings): Automation centre over the alert rules (migration 0612, contract 0.15.473)

Status: built in this draft PR (branch `fix/mirror-0838-my-alert-rules`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/api/prisma`: 1 file(s)
- `pmis/apps/api/src`: 3 file(s)
- `pmis/apps/api/test`: 2 file(s)
- `pmis/apps/web/src`: 13 file(s)
- `pmis/contracts/openapi.yaml`: 1 file(s)
- `pmis/db/sql/0838_my_alert_rules.sql`: 1 file(s)
- `pmis/db/sql/app_grants.sql`: 1 file(s)

Migrations touched: 3.

## Commits
- My alert rules: row security forced on both tables, column grants only, CI test
- Point HANDOVER and openapi history at the renamed 0838 mirror
- Rename db/sql mirror to 0838_my_alert_rules.sql to match its migration (byte-identical)
- Regenerate schema
- Data reset docs and app grants for the personal alert rule tables
- Repair the alert rule list schema block and regenerate the api types
- fix(db): alert_rule joins mail_kind_catalogue in 0838; the test record is a global one
- Move myAlertRules() from the result interface into the jobs service class
- Regenerate schema
- Regenerate schema
- Regenerate schema
- Where-used entry for the automation settings section

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
