# Untyped references: typed, or a written reason (gap 3 of the 2026-12-02 review)

Ahmed approved (2026-12-02, Q1) typing the untyped `_id` / `_no` fields with existing types. No new table, no new key, no new field type.

Each of the 20 baseline entries was read against its migration and code:
- Already typed in another way, reason written: invoices.supplier_party_id (picker over the Contractors list, stores an external_parties id, D58), car_dispatcher.site_id (a system copy of the record's site), rf_design.cluster_id and rf_design.site_owner_id (site identity values next to the declared pickers cluster_link_id and site_owner_contact_id).
- Own key of the record (other registers link to it): change_control.change_id, deliverables.deliverable_no, invoices.invoice_no, procurement.po_wo_no, procurement.pr_no, risks.risk_id, tools_equipment.equipment_no, warehouse.doc_no.
- A value from a document, plate, meter or asset: acquisition.contract_no, car_dispatcher.plate_no, change_control.change_ticket_id (outside ticket number), gecol.meter_no, tools_equipment.certificate_no, tools_equipment.serial_no.
- Not changed, still in the baseline with a named owner: deliverables.acceptance_record_id (typed when #967 and #1766 land) and gecol.pr_no (it should be read from Procurement; needs a lookup field, review gap 2, not approved).

Mechanism reused: `fixtures/links-settings-reasons.json` of #2012 (a reason of 40+ characters; a reason that no longer offends fails; an entry cannot be in both files). Baseline untyped_ref 20 to 2. Changing a field's stored type was not done: a stored text value (a number typed by hand, a code) is not a record id, and the save check of a typed field would reject it.

No migration, no permission change, no contract change.
