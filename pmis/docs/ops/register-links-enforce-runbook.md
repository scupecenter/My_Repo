# Switching on the declared register links (enforce)

Review gap 4 of 2026-12-02, approved by Ahmed (Q1): run the orphan check, then switch a declared link on only where it has no orphan. This is an operational step on the live database; no code, table or key is added by this page.

## Why it is a Settings step and not a migration
The switch is a configuration change that needs a System Admin, a reason and an audit row (`PUT /settings/register-links`, 0712). `log_audit_write` refuses a call without a signed-in actor, so a migration cannot write that row. The check also depends on the data of each installation.

## Steps (System Admin)
1. `GET /registers/links/orphans` (Settings > Registers > Links shows the same counts). Each active link has `rows_with_value` and `orphan_rows`.
2. A link with `orphan_rows` = 0: switch `enforce` on in Settings > Registers > Links, with the reason "orphan check clean", or send `PUT /settings/register-links` with `{from_register, field, enforce: true}` for it and a reason. Several links may go in one call.
3. A link with orphans: leave it off. Open the rows (the alert `link_orphans` and the orphan report list example ids), correct or void the records, run step 1 again.
4. What enforce does: while a record is in entry and only when the value changed, the id must be a current approved record of the target (0408). Old rows are never refused; a link is switched off, never removed.
5. Report to the owner per link: switched on, or the orphan count that blocks it.

Not done here: the check could not be run in the build environment (no database). Nothing was switched on.

## Declared links seeded with enforce off (from the migrations, 408 to 1136)
| Link (register.field) | Target register | Migration |
|---|---|---|
| warehouse.procurement_order_id | procurement | 408_register_links.sql |
| dismantle.procurement_order_id | procurement | 408_register_links.sql |
| issues.procurement_order_id | procurement | 408_register_links.sql |
| quality.procurement_order_id | procurement | 408_register_links.sql |
| change_control.procurement_order_id | procurement | 408_register_links.sql |
| car_dispatcher.procurement_record_id | procurement | 408_register_links.sql |
| financial_advances.procurement_record_id | procurement | 408_register_links.sql |
| invoices.procurement_record_id | procurement | 408_register_links.sql |
| hlc.procurement_record_id | procurement | 408_register_links.sql |
| financial_advances.advance_id | financial_advances | 408_register_links.sql |
| issues.risk_entity_id | risks | 408_register_links.sql |
| dismantle.closing_rn_id | warehouse | 408_register_links.sql |
| lessons_learned.incident_id | incidents | 595_extra_register_links.sql |
| lessons_learned.issue_id | issues | 595_extra_register_links.sql |
| incidents.permit_id | permits_hse | 595_extra_register_links.sql |
| car_dispatcher.parent_booking_id | car_dispatcher | 595_extra_register_links.sql |
| financial_advances.parent_advance_id | financial_advances | 595_extra_register_links.sql |
| as_built.warehouse_record_id | warehouse | 888_remaining_register_links.sql |
| meetings.issue_id | issues | 888_remaining_register_links.sql |
| meetings.risk_id | risks | 888_remaining_register_links.sql |
| meetings.change_id | change_control | 888_remaining_register_links.sql |
| meetings.procurement_record_id | procurement | 888_remaining_register_links.sql |
| gecol.procurement_record_id | procurement | 1080_gecol_procurement_link.sql |
| acquisition.permit_id | permits_hse | 1081_site_chain_links.sql |
| acquisition.rf_design_id | rf_design | 1081_site_chain_links.sql |
| rf_design.acquisition_id | acquisition | 1081_site_chain_links.sql |
| readiness_handover.as_built_id | as_built | 1081_site_chain_links.sql |
| readiness_handover.snag_record_id | quality | 1081_site_chain_links.sql |
| deliverables.contractor_id | contractors | 1082_contractor_links.sql |
| tools_equipment.contractor_id | contractors | 1082_contractor_links.sql |
| tools_equipment.warehouse_record_id | warehouse | 1082_contractor_links.sql |
| daily_plan.contractor_id | contractors | 1082_contractor_links.sql |
| risks.contractor_id | contractors | 1082_contractor_links.sql |
| risks.meeting_id | meetings | 1082_contractor_links.sql |
| rf_design.site_owner_company_id | contractors | 1087_owner_company_links.sql |
| acquisition.owner_company_id | contractors | 1087_owner_company_links.sql |
| deliverables.acceptance_record_id | acceptance_tests | 1087_owner_company_links.sql |
| contract_boq.contractor_record_id | contractors | 1130_contract_boq_register.sql |
| contract_boq.procurement_record_id | procurement | 1130_contract_boq_register.sql |
| warranty_dlp.contractor_record_id | contractors | 1136_warranty_dlp_register.sql |
| warranty_dlp.as_built_record_id | as_built | 1136_warranty_dlp_register.sql |
| warranty_dlp.snag_record_id | quality | 1136_warranty_dlp_register.sql |

Also declared with enforce off by 1155 (dependent links): hse_indicators.ncr_record_id to ncr_capa, site_leases.stakeholder_id to stakeholder_directory, om_tickets.warranty_record_id to warranty_dlp, material_reconciliation.boq_record_id to contract_boq, lessons_learned.ncr_record_id to ncr_capa. Links added in Settings by an administrator are not in this list; the screen shows them all.
