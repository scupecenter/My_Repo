# RF design and acquisition P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, rf_design and acquisition). Migration 4142, mirror `db/sql/4142_rf_acquisition_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **RF design**: `antenna_model`, `antenna_vendor`, `antenna_gain` (RF design), `frequency_band`, `channel`, `eirp_dbm` (MW), `tssr_file`, `link_budget_file` (files, LLD and remark). The HLD and frequency-license documents already exist as document slots; the lists (`site_type`, `tower_owner`, `tower_type`, `tssr_status`, ...) are Settings lists since 056.
- **Acquisition**: `plot_area_sqm` (Candidate), `access_road`, `power_available` (yes_no, Survey), `rent_amount`, `rent_currency`, `payment_frequency`, `deposit`, `lease_term_months`, `contract_file` (Contract and lease). The landlord already has the `owner_company_id` link to `contractors` (1087) — the review's note predates it.

Out of scope: per-sector structure of `azimuths`/`tilt` (a model change, not a field).
