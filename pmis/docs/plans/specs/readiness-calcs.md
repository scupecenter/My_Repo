# Readiness & Handover calculated columns (RG-RDY)

Status: built (migration 5135). Spec: docs/spec/registers-and-streams.md 3.11; story RG-RDY.

## The gap
The Readiness & Handover register had its input fields but not its calculated columns: Open Controls (D), Ops Acceptance Valid Date (L), HOTO Package Valid Date (O), Closure Ready (T) and Final Closure (U). The Master feed (120) already computes the HOTO date for the Site 360 cell; the register itself showed nothing.

## What the migration does (additive, idempotent)
1. `readiness_calcs(p_ids uuid[])`: batch like `readiness_controls()` of 5133, one jsonb answer per record id, regions of the caller apply. Computed on read; nothing is stored.
   - `open_controls`: the controls still missing, listed by name (commissioning power safe, uplink ready, ops acceptance, site access and keys, HOTO package, legacy handover on swap sites, obligations closure date, closure approved by, closure approval date, an unfinished CW FAC or TE FAC task, a blocking quality record, a change control in flight). Blank when nothing is missing.
   - `ops_acceptance_valid_date`: the O&M Acceptance Date when the checklist is Done and O&M Accepted By is set, or the checklist is N/A with a reason and an approver, and the date is inside 2020-2035.
   - `hoto_package_valid_date`: the later of Site Access & Keys Handover Date and HOTO Package Actual Date, both inside 2020-2035 (the same formula the Site 360 cell reads).
   - `closure_ready`: Yes when the CW FAC and TE FAC tasks (B15/D17, D18) are done where they exist (approved, na or skipped, or marked N/A), no blocking Quality record is open for the site, and Obligations Closure Date, Closure Approved By and Closure Approval Date are set.
   - `final_closure`: the Closure Approval Date when Closure Ready is Yes.
2. The five fields are seeded as derived register fields (the system fills them, they are never typed; a typed value under the same key is dropped on write). EN and AR labels.
3. `registers.service.ts` merges the answer into the record data on read, next to the 0363 derived values.

## The blocking rule
The Quality Blocking predicate is written out inline in the function because `quality_is_blocking()` (5133) is not yet on main; the rule text is identical (an unreleased Hold point, an unclosed NCR, or an open Major, Critical or ungraded snag; closed, N/A and voided records never block). When 5133 lands the two agree by construction.

## Settings and permissions
No table, role, permission key or grant change. The fields appear in the register screens as derived columns.

## Limits
Values reflect the current record and the site's current tasks and quality records on each read; approved records are not rewritten. The function assumes the seeded field codes of 024.

## Tests
`apps/api/test/readiness-calcs.test.ts`: L under each checklist path and the date window, O either way and the window, open_controls contents, T and U with a full record, the blocking-quality cases, the CW FAC / TE FAC task states, a change control in flight, and records of other registers ignored.
