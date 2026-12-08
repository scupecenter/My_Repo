# Links for acquisition, RF design and readiness handover (LS-1 item 1)

Status (checked against main 2026-12-04): built, code found: `db/sql/1081_site_chain_links.sql`.

Migration 1081 (mirror `db/sql/1081_site_chain_links.sql`). Additive: optional fields and `register_links` rows only. No table, no grant, no permission change.
Migration 1771 (mirror `db/sql/1771_site_chain_links.sql`). Additive: optional fields and `register_links` rows only. No table, no grant, no permission change.

Links: acquisition.permit_id -> permits_hse; acquisition.rf_design_id -> rf_design; rf_design.acquisition_id -> acquisition; readiness_handover.as_built_id -> as_built; readiness_handover.snag_record_id -> quality.

Reuses `register_links` (0409). Enforce stays off until the orphan report is clean. Fields go to the last section of each register.

Rollout: applies to acquisition, rf_design, readiness_handover. Not here: stakeholder directory and library document links (separate mechanisms, queued).
