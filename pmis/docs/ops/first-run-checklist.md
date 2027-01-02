# First-run checklist (after a fresh install)

What a new installation starts with, and what to set before real use. Product
settings are changed in the app by a System Admin; activation features need no
database edit, server file, environment variable, or extra code. The installer
prints the sign-in address and creates the first System Admin.

| Item | Starts as | Where to change it |
|---|---|---|
| Product identity | The Telecom Asset Lifecycle Management (ALM) Platform name, editable for the installation. | Settings > Branding: set the visible name and identity. |
| Hierarchy | Steering Committee, Portfolio Management, direct projects or optional Programs, PMO & Governance, Project Delivery (PMIS), Asset Handover & Custody, and Operations & Maintenance (O&M). | Settings: confirm governance, Program use, and PMO type. A project works with no Program. |
| Regions | One initial region, `REGION-1` ("Region 1"). Sites and role assignments need at least one region. | Settings > Lists (regions): rename it and add the others. |
| Work calendar | `std`: Friday and Saturday weekend. The public holidays of 2026 and 2027 are loaded; religious dates are marked tentative. | Settings > Calendar: confirm or edit the holidays and the weekend for your country. |
| Training mode banner | Off. | Settings > Training mode: switch it on with a text and a reason. |
| Permission profiles, roles, workflow, SLA rules | The standard set is loaded. Roles and positions are editable; the workflow is versioned. | Settings > Roles and permissions; Workflow admin. |
| Identity | Local sign-in for the first System Admin. | Settings > Identity: configure local sign-in and, when required, SSO/SCIM; create a second System Admin before enforcing MFA. |
| Mail and connectors | Off and not configured. Nothing is sent or synced. | Settings > Integrations & Connectors: enter the data and sealed secret on screen, run Test Connection, then activate. See [`connectors.md`](connectors.md). |
| Backups | Schedule and retention are shown in Settings; server backup installation remains an operator task. | Settings > Data > Backup; operator procedure in the RUNBOOK sections 3 and 8. |
| Alert rules | None are created by default. | Settings > Alert rules. |

Every activation feature follows the same rule: off by default, data or sealed
key entered on screen and never displayed, connection test bound to the saved
settings, then activate, deactivate, or delete from the same screen.
