# Audit entity modules (links program, LH-17 follow-up)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Migration 1085 (mirror `db/sql/1085_audit_entity_modules.sql`). Additive: one setting value is extended. No table, grant, policy or reader change.

Problem: an audit row gets its module key from `logs.audit.entity_modules`. A type with no entry has no module, so scoped History and Audit Log readers did not see its rows, only full readers did (for example the link events of a company or a document).

Mapped: company, company_document, company_contact, company_onboarding, company_import, company_score, company_score_adjustment to contractors; document, task_delay_period, site_draft to sites; wh_rma, warehouse_reorder_limit, warehouse_region_vendor to warehouse; snag_type, snag_severity to quality; report, export_schedule to reports; daily_plan, daily_plan_import to the module of the daily_plan register.

An entry already in the map wins. Rows already written keep their module (the audit log is append only), so the change applies to new rows.

Not mapped (no clear owning module, stay full-reader only): cluster, absence, library_generated_doc, library_form_template, alert_rule, outbound_destination, ui_asset, register_* and master_* configuration types, list_catalogue, security types.

Rollout: applies to every audit row of the mapped types written from now on. Does not apply to the unmapped types above, on purpose.
