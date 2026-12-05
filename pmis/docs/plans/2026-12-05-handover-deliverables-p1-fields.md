# Readiness & handover and deliverables P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, readiness_handover and deliverables). Migration 4140, mirror `db/sql/4140_handover_deliverables_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Readiness & handover**: `open_snags_count` (a count; the quality link `snag_record_id` exists), `hoto_package_file` (file), `om_accepted_by_user` (user; the legacy free-text `om_accepted_by` stays), `acceptance_conditions`, `acceptance_exceptions`, `receiving_party`.
- **Deliverables**: `submitter`, `reviewer`, `acceptor` (users), `revision_no` (text).

Out of scope: `deliverables.task_code`/`gate_code` as validated references (they are code links by design) and the required-ness of dates (validation, not a field).
