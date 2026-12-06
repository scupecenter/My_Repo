# Rate Cards register (FT2-07, migration 8261)

The agreed unit rates of a contractor or supplier for an item, with the period they are valid, so a price is looked up instead of retyped.

- Key and module: `rate_cards`. Two approval levels, project-wide records. Template: `TPL-RATE-CARDS`.
- Lists are editable in Settings > Dropdown lists: RateBasis, RateStatus.
- Links declared in Settings > Register links (not enforced until the orphan check):
- `contractor_record_id` -> `contractors` (label: contractor_name, team_name).
- `boq_record_id` -> `contract_boq` (label: boq_no, item_desc).
- `tender_record_id` -> `tenders` (label: tender_no, title).
- Permissions: the Matrix row is empty in the seed and no grant is seeded. The module key `rate_cards` is a new permission module, so the merge of this register is held for the owner's yes.
- Data reset: one part (`rate_cards`) in `data_reset_parts()`; plan row `rate_cards` (registers, project).
- Phones: the generic register form and list are responsive; nothing screen-specific.

## Design note

Benchmarked on ISDP rate tables and Jira/Monday price lists: one row per item rate with unit, rate, basis and validity window, linked to the Contractors register, the Contract BOQ line it prices and the Tender it came from. Reuses the BOQ package and unit lists (Settings > Dropdown lists). Money stays a plain number in the project currency; multi-currency conversion is the existing manual exchange-rate setting and is not duplicated here.

## Rollout

Applies to: a new register with its template, lists, Matrix row, side-menu entry, data-reset part and declared links. Does not apply: no workflow change, no dashboard card, no automation. New register starts hidden from everyone until the module is granted.
