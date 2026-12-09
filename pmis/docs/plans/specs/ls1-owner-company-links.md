# Owner company links, risk owner user and affected sites picker (LS-1 item 1)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Status (checked against main 2026-12-04): built, code found: `db/sql/1087_owner_company_links.sql`.

Migration 1087 (mirror `db/sql/1087_owner_company_links.sql`). Additive: optional fields and `register_links` rows only. No table, no grant, no permission change.

Links: rf_design.site_owner_company_id, acquisition.owner_company_id (contractors company), deliverables.acceptance_record_id (acceptance_tests), risks.risk_owner_user, risks.affected_site_list.

Reuses `register_links` (0409). Enforce stays off until the orphan report is clean. Fields go to the last section of each register.

Rollout: applies to RF design, acquisition, deliverables and risks; does not apply to the old text fields (kept as is) and not to contacts, documents, clusters or fleet vehicles, which are not registers

## Done (verified 2026-12-09)

- rf_design.site_owner_company_id: db/sql/1087_owner_company_links.sql
- acquisition.owner_company_id: 1087
- deliverables.acceptance_record_id: 1087
- risks.risk_owner_user: 1087
- risks.affected_site_list: 1087
