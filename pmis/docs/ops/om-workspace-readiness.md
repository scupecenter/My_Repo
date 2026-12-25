# O&M workspace and readiness (999744, PR8 of 8)

Workspace Switcher, Site Hub, mobile delta sync, QR presence, internal
sharing, and Operational Readiness / Go-No-Go / Hypercare. Off by default
(`om.workspace`).

The switcher rides `project_members.is_default` (7226): membership decides
scope, the default flag only remembers the last workspace. Site Hub
aggregates the same site row with open faults, FAC, custody transfers,
readiness, QR label presence (never the token; ensure/resolve stay with the
QR doors of 999685) and the latest metrics snapshot. Mobile sync is a
scoped delta over fault events with a per-device acknowledgement ledger;
offline writes still pass the same transition door on reconnect. Sharing is
internal, named-user, view-only, same-project members only, expiring inside
the Settings ceiling; no anonymous public link is created here.

Readiness: GO requires a non-empty checklist with every item passing;
NO-GO records the blocking reason; GO starts Hypercare for the configured
days; exit needs hypercare elapsed (or a waiver reason) and no open
critical fault. A person decides every gate; AI can summarise and never
decide (can_execute hard false).

API: `GET/PUT /settings/om-workspace`, `GET/POST /om/workspaces`,
`GET /om/site-hub`, `GET /om/mobile-delta`, `POST /om/mobile-acks`,
`GET/POST /om/shares`, `POST /om/readiness-gates`,
`PATCH /om/readiness-gates/{id}`. Web page: `/om` (OmWorkspace).
