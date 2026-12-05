# Grid power (gecol) P0 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (`registers-best-practice-review-2026-12-05.md`, section 1.1). The grid power register matches spec §3.5 but cannot record the real-world facts of a utility power connection. This adds the missing fields as data seeds (migration 4132, mirror `db/sql/4132_gecol_p0_fields.sql`). Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

## Fields (register `gecol`)

- **Status of its own** — `gecol_status` (list_code, catalogue `GecolStatus`, in the list): "waiting on utility / rejected / cancelled" had no place. The catalogue is seeded **pending** and **open** (`allow_other`): the owner fixes the values in Settings (Q95), and wording already written keeps saving. Seeds: In progress, Waiting on the utility, Rejected, Cancelled, Energized.
- **Utility references** (section Request) — `application_no`, `quote_ref` (quotation / calculation reference), `utility_account_no`.
- **Capacity** (section Survey and layout) — `capacity_kw`, `capacity_kva`, `voltage_level`, `phase_type` (list: Single-phase, Three-phase).
- **Costs** (section Notice and works) — `connection_fee`, `deposit`, `payment_ref`.
- **Meter** (section Meter and power-on) — `meter_type`, `meter_tariff`, `meter_reading_start`.
- **Evidence** (section Acceptance) — `evidence_file` (file: layout, AAT or energization certificate).
- **Contractor as a link** — `contractor_party` (text) + `register_links` row to `contractors` (record type company, label `contractor_name` / `contract_ref`, `same_site` false, `enforce` false — a hint, not a constraint). The legacy free-text `contractor` stays untouched.

## Out of scope

The not-blocking findings of the review (the step-order warning setting, the spec DQ07 refusal for AC = N/A) are validation behaviour, not fields, and are not changed here.
