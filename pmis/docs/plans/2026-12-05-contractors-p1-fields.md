# Contractors P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, contractors). Migration 8010, mirror `db/sql/8010_contractors_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Contact details** (section Company): `contact_email`, `contact_phone`, `address`.
- **Contract money** (section Contract): `contract_value`, `contract_currency` (list LYD/USD/EUR).
- **Bank / payment** (section Contract): `bank_name`, `bank_account_no`.

Out of scope on purpose: licence/registration numbers and capacity (headcount/equipment) are excluded by owner decision D26; `company_type`, `team_type` and `specialization` are already Settings lists (056: CompanyType, TeamType, TeamSpecialization) so the review's "free text" note is already fixed; `contract_scopes` staying comma-separated text is a validation change, not a field.
