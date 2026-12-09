# Link fields can point at a cluster, a company contact or a site document, and the booking vehicle is a declared link (LS-1 item 1)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.



Migration 1088 (mirror `db/sql/1088_table_link_picker.sql`). Additive: optional fields and `register_links` rows only. No table, no grant, no permission change.

Links: rf_design (cluster_link_id, site_owner_contact_id, hld_doc_id, frequency_license_doc_id), acquisition.owner_contact_id, car_dispatcher.vehicle_id.

Reuses `register_links` (0409). Enforce stays off until the orphan report is clean. Fields go to the last section of each register.

Rollout: applies to RF design, acquisition and the car dispatcher booking; does not apply to deliverables task_code/gate_code (task data, not a list) and not to the old free-text fields (kept)


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Migration 1088: rf_design fields cluster_link_id, site_owner_contact_id, hld_doc_id, frequency_license_doc_id as link pickers | 1088_table_link_picker lines 142 to 145 |
| 2 | acquisition.owner_contact_id link field | 1088_table_link_picker |
| 3 | car_dispatcher.vehicle_id declared as a register_links link | 1088_table_link_picker header line 10 |
| 4 | Reuses register_links (0409); enforce off until orphan report clean; fields in the last section; no table, grant or permission change | 1088_table_link_picker; register-links.test.ts |
