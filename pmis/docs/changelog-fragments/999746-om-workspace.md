# O&M workspace (999746)

Portfolio / Delivery / O&M are three perspectives over the existing
engines: a workspace switcher with role routing in the shell, the O&M
dashboard inside the Dashboard engine (`/dashboard?workspace=om`), a
per-site mobile QR in Site Hub, customer links over the existing portal,
dashboard share links (the envelope may carry `workspace`) and Site Hub,
Ask with `can_execute=false` hard and external accounts blocked, and
Settings > Screens > O&M workspace (`dashboard.om_workspace`) visible by
`admin.settings` view permission.

The site lifecycle moves one step at a time: IN_EXECUTION, READINESS,
PAC (+spare), HYPERCARE_DLP, FAULT, CUSTOMER_SITE (+SubWO), FAC,
RETENTION. Each step is gated by the owning register module in the site
region, writes an append-only event and an audit row, and a FAULT opens
one entry draft in the existing corrective_work_orders register. No
parallel surface, register, dashboard or permission is created.

Folded into #4476 with #4478/#4479 closed as duplicates; migrations
999744/999745/999746, off by default from either Settings door.
