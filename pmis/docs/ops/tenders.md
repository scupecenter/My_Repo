# Bids & Tenders register (FT2-06, migration 8260)

The tender or bid package of the project: what is tendered, who was invited, the bids received, the evaluation and the award, linked to the contractor who won and the procurement record it becomes.

- Key and module: `tenders`. Two approval levels, project-wide records. Template: `TPL-TENDERS`.
- Lists are editable in Settings > Dropdown lists: TenderType, TenderStatus.
- Links declared in Settings > Register links (not enforced until the orphan check):
- `awarded_contractor_record_id` -> `contractors` (label: contractor_name, team_name).
- `procurement_record_id` -> `procurement` (label: po_wo_no, pr_no).
- Permissions: the Matrix row is empty in the seed and no grant is seeded. The module key `tenders` is a new permission module, so the merge of this register is held for the owner's yes.
- Data reset: one part (`tenders`) in `data_reset_parts()`; plan row `tenders` (registers, project).
- Phones: the generic register form and list are responsive; nothing screen-specific.

## Design note

Benchmarked on Jira Service Management request types, Monday procurement boards and ISDP sourcing: one row per tender with type, status, dates, bid counts and the award. The winning contractor and the resulting procurement record are picked from the existing Contractors and Procurement registers (declared links, not copies). Bid counts and the lowest bid are typed by the evaluator; per-bidder price sheets are a named follow-up that would sit on Rate Cards (FT2-07).

## Rollout

Applies to: a new register with its template, lists, Matrix row, side-menu entry, data-reset part and declared links. Does not apply: no workflow change, no dashboard card, no automation. New register starts hidden from everyone until the module is granted.
