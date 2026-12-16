# AH-02: contractor licence and evaluation link (migration 4227)

Row text: "Contractor scope/license/active-status fields (+ evaluation)" (Ahmed 11-26 20:36 and 11-28).

Diffed first. The contractors register already has scope (`contract_scopes`, `specialization`) and active status (`company_status`, `contract_status`, which drives the external party). Not added again.

Added (register fields in the Contract section, list values editable in Settings, Lists):
- `license_no`, `license_issued`, `license_expiry` (a date field, so Settings alert rules of kind date_approaching offer it), `license_status` (list ContractorLicenseStatus: Valid, Expiring, Expired, Suspended, Not required).
- `evaluation_meeting_id`: declared link to the Meetings record of the evaluation review (same pattern as risks.meeting_id), same-site off, check off until switched on in Settings, Register links. The rating stays computed from the data (0180) and is never typed.

Additive only: no table, no grant, no permission change.
