# Register inline list options move to catalogues (audit B3)

Problem: several register fields carried their list options inline as JSON in `register_fields.options`
(contractors.contract_status, permits_hse.permit_stream, dismantle.execution_mode, procurement.delivery,
change_control.withdrawn, change_control.approval, as_built.part_not_applicable). The Register columns screen assigns
a field its catalogue but never edited inline options, so an admin could not manage these lists anywhere.

Design (the list catalogue of 0056, the fixed codes of 0849, nothing new to maintain):
- Six critical catalogues in Settings > Registers > Lists: `ContractStatus` (Active, Suspended, Terminated, Expired),
  `PermitStream` (CW, TE, ACQ, OM), `ExecutionMode` (Outsourced, In-House), `Delivery` (Outsourced, In-House,
  TE Vendor - the same idea as the execution mode, one value wider), `YesMarker` (Yes) and `ApprovalMarker`
  (Approved). Codes and the active flag are fixed by 0849's `fixed_codes_list_guard` (extended): contract
  availability, the permit-stream checks, the execution and procurement branching and the change/as-built markers
  read the codes. Labels, order and colour are managed in the screen.
- The seven fields point at their catalogue (`list_catalogue`) and drop the inline options. Stored record values
  already are the codes, so no record data changes; `reg_clean_data` validates a list field against its catalogue
  first (0056), exactly where it read the inline options before. The API resolves the options from the catalogue for
  the web (the permit-stream label overlay is unchanged and matches the seeded labels).

Not changed: grants, RLS, the permit_types stream CHECKs, the posting and validation logic, the derived approval
write, the web (options are resolved server-side as before).
