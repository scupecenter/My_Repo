# Auto-read rules: the default set (FINAL-R2, migration 8021)

The auto-read engine (8020, L1: setting `registers.link_derive`, the door `register_link_derive`, the Settings screen) shipped empty;
#654, #778, #983 and #985 seed no rules. This migration loads the default set, editable afterwards in Settings with a reason and audit.

- When a person picks the linked record in a record form, the still-empty fields fill from it; the person can still change them (a copy,
  never a read-only derive).
- Defaults: an invoice reads PO/WO No. and PR No. of its order (`order_po_wo_no`, `order_pr_no`); a warehouse document reads PO/WO No.
  and PR No. of its order; a quality point reads the Team of its order; a dismantle reads the RN number of its closing return note
  (`closing_rn_ref` from the warehouse `doc_no`).
- grid_power, optical_fiber, car_dispatcher and financial_advances are not in the set: they show the contractor and the PR/PO of the order through the
  SHOW derive rules (0363, grid_power extended by 1090), so a copied value would be a second entry.
- Not covered: approval fills (#654's engine) have no default pair of real fields (the order register has no invoice-number or
  delivery-date field); roll-up defaults (#983) and derive store modes (#985) live in migrations numbered after this one and are loaded
  once those land. Both stay editable in Settings at any time.
