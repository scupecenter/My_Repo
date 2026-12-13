# C3-19 Duplicate number warning, a setting of the column

Status: built in this PR (migration 8005, contract 0.15.8005). Source: deep review area 3, finding C3-19 (verdict: execute). Extends B2 (`docs/specs/b2-duplicate-prpo-warning.md`).

## Agreed requirements
The duplicate check of B2 is generic, but the list of columns it covered was fixed in code (Procurement PR No. and PO / WO No., Grid power PR No.). Other registers with a number that identifies one thing got no warning. The list must be a setting, not code, and the numbers that identify one thing must warn by default. Warn only, never block.

## Decisions
- One flag per column, `register_fields.warn_duplicates` (false = off), edited in Settings > Register columns next to the prefill flag. Same door pattern as `prefill_from_last`: System Admin or a delegate of `fields.edit`, reason required, optional If-Match, audited (`register_field_warn_duplicates`). Only a text column can be switched on (422 otherwise): the comparison is of trimmed, case-insensitive text.
- No list in code any more. The server reads the flag for the `duplicate_number` warning on a record and for `GET /registers/{key}/duplicate-check` (422 when the column is not flagged); the record form shows the soft note for a flagged column from the register definition (`fields[].warn_duplicates`).
- Seeded on: the three columns of B2 (Procurement `pr_no`, `po_wo_no`, Grid power `pr_no`), so nothing changes for them, and the numbers that identify one thing: Grid power `meter_no`, Car Dispatcher `plate_no`, Tools & Equipment `equipment_no` and `serial_no`, Invoices `invoice_no`. Not seeded, because the same value is legitimate on several records: Contract Quantities `boq_no`, Deliverables `deliverable_no`, as-built serials per period, Optical fiber `pr_no` (read from Procurement). An admin can change any of it in Settings.
- Warn only. No record changes, no permission or role changes, no new access.

## Covered and excluded
- Covered: every register record form and the warnings box of the record, the settings screen, the register definition, the contract and the mock API (EN and AR).
- Excluded: bulk template upload (a warning shows on the saved record afterwards, as in B2) and making a duplicate blocking (a separate decision, E-09).

## Verification
API: `register-columns.test.ts` (flag door, admin only, text only, stale version, audit, check follows the flag), `duplicate-numbers.test.ts` (migration seed and mirror). Web: `registerColumns.test.tsx` (seeded on, switch from the list, served to the form, check follows). Rollout: additive migration; with the seed, behaviour of the three B2 columns is unchanged.
