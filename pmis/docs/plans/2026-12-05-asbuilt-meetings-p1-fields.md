# As-built and meetings P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, as_built and meetings). Migration 4141, mirror `db/sql/4141_asbuilt_meetings_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **As-built**: `drawings_file` (file), `revision_no`, `revision_date`, `installer`, `tester`, `checker` (users, TE submission), `vswr`, `pim`, `throughput_mbps` (test values, MW).
- **Meetings**: `venue`, `start_time`, `end_time`, `duration_minutes`, `chair` (user), `distribution_list` (Minutes).

Out of scope: serial numbers per installed item live in `as_built_items` (structural, review section 1.3 note); per-sector structure of `azimuths`/`tilt` (rf_design) is a model change, not a field.
