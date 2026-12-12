# First-run checklist (after a fresh install)

What a new installation starts with, and what to set before real use. Everything below is changed in the app (Settings) by a System Admin;
nothing needs a database edit. The installer prints the sign-in address and creates the first System Admin.

| Item | Starts as | Where to change it |
|---|---|---|
| Regions | One placeholder region, `REGION-1` ("Region 1"). Sites and role assignments need at least one region. | Settings > Lists (regions): rename it and add the others. |
| Work calendar | `std`: Friday and Saturday weekend. The public holidays of 2026 and 2027 from `db/seed/holidays-2026-2027.csv` are loaded; religious dates are marked tentative. | Settings > Calendar: confirm or edit the holidays and the weekend for your country. |
| Training mode banner | Off (`ui.training_mode`, migration 0829). | Settings, training mode: on with a text and a reason. |
| Permission profiles, roles, workflow v1, SLA rules | Loaded by migration 0013 (the standard set). Roles can be edited; the workflow is versioned. | Settings > Roles and permissions; Workflow admin. |
| Outbound mail | Not configured: `SMTP_*` in `/etc/gsdn-pmis/pmis.env` are empty until set. Nothing is sent. | Edit `pmis.env`, then `systemctl restart gsdn-pmis-api`; see the RUNBOOK variable table. |
| Backups | Installed only if chosen in the installer. | `tools/install/install-db-backup.sh`, `install-file-backup.sh`; RUNBOOK sections 3 and 8. |
| Alert rules | None are created by the migrations. | Settings > Alert rules. |

Features added later list their own defaults here when they merge.
