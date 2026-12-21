# Link fields can point at a cluster, a company contact or a site document, and the booking vehicle is a declared link (LS-1 item 1)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Migration 1088 (mirror `db/sql/1088_table_link_picker.sql`). Additive: optional fields and `register_links` rows only. No table, no grant, no permission change.

Links: rf_design (cluster_link_id, site_owner_contact_id, hld_doc_id, frequency_license_doc_id), acquisition.owner_contact_id, car_dispatcher.vehicle_id.

Reuses `register_links` (0409). Enforce stays off until the orphan report is clean. Fields go to the last section of each register.

Rollout: applies to RF design, acquisition and the car dispatcher booking; does not apply to deliverables task_code/gate_code (task data, not a list) and not to the old free-text fields (kept)
