# Trigger coverage (G-B20, G-B21) — records review 2026-12-05

Migration 4159, mirror `db/sql/4159_trigger_coverage.sql`.

- **G-B20** `b_reg_link_entry_checks`: entry-time validation of the optional links of `incidents`, `lessons_learned`, `contract_boq`, `warranty_dlp` — exactly the fields outside the hand-written contractor/table-link lane (G-B05/G-B07): `incidents.permit_id`, `lessons_learned.incident_id`/`issue_id`, `contract_boq.warehouse_item_id`/`procurement_record_id`, `warranty_dlp.as_built_record_id`/`snag_record_id`. Each check reads its declared `register_links` row (target, state, record type, same_site); clear per-field errors. Settings row `links.entry_checks` switches each register's check (default **on** — the pattern ruled for the entry-time trigger class; an empty value simply removes the key, so existing flows only change when a wrong id is typed). `daily_plan` has no link of its own outside the G-B07 list, so it is not in this trigger.
- **G-B21** the generic custom-field check (`custom_validate`, 0007) now fires for the 12 enabled registers that lacked it: warehouse, dismantle, car_dispatcher, financial_advances, invoices, incidents, lessons_learned, deliverables, tools_equipment, daily_plan, contract_boq, warranty_dlp. The disabled `site_creation` and the Matrix/scope rows stay without by design.

No table, no permission, role or grant change.
