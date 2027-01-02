# Links for acquisition, RF design and readiness handover (LS-1 item 1)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Migration 1081 (mirror `db/sql/1081_site_chain_links.sql`). Additive: optional fields and `register_links` rows only. No table, no grant, no permission change.

Links: acquisition.permit_id -> permits_hse; acquisition.rf_design_id -> rf_design; rf_design.acquisition_id -> acquisition; readiness_handover.as_built_id -> as_built; readiness_handover.snag_record_id -> quality.

Reuses `register_links` (0409). Enforce stays off until the orphan report is clean. Fields go to the last section of each register.

Rollout: applies to acquisition, rf_design, readiness_handover. Not here: stakeholder directory and library document links (separate mechanisms, queued).
