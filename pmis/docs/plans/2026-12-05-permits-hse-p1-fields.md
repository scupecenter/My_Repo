# Permits & HSE P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, permits_hse). Migration 4136, mirror `db/sql/4136_permits_hse_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **The permit itself** (section Permit): `permit_file` (file), `issuing_authority`, `permit_fee`, `fee_receipt_ref`.
- **Renewal** (section Validity): `renewal_of` (text + `register_links` self-link, same site, labels `permit_type`/`status`, enforce false) and `renewal_reminder_date`.
- **N/A approver as a user** (section N/A): `na_approved_by_user` (user). The legacy free-text `na_approved_by` stays untouched.

Already fixed: the PTW checks (`jsa_tra`, `toolbox_talk`, `work_at_height`, `lifting_plan`, `loto`, `rescue_plan`) are the Settings list EHSCheck since 056 — the review's "free text" note predates that link.
