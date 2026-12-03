# Links and Settings CI guard

Rule (Ahmed, 2026-11-29): every register is fully linked to related registers and entities, and every list, option and config is editable in Settings. This guard keeps that true after the open PRs merge.

What it checks (API test, reads the migrated database):
1. `no_links`: an enabled, active register with no `register_links` row as source or target.
2. `inline_options`: an active `list` field whose options are typed in the field (an array) with no list catalogue.
3. `untyped_ref`: an active, not derived `text` field whose code ends in `_id` or `_no` and is not a declared link field.
4. `untyped_name_ref`: the same reference rule for names, not only codes with an `_id`/`_no` suffix: an active, not derived `text` field whose code names a record kind (contractor, supplier, company, party, owner, landlord, stakeholder, vendor, client, tenant) and is not a declared link field. Codes ending `_id`/`_no` stay in `untyped_ref`, so a field is judged once.
5. `orphan_list`: an active list catalogue that no register field uses.

Ratchet: `apps/api/test/fixtures/links-settings-baseline.json` holds the offenders known when the guard was added. A new offender fails; a baseline entry that no longer offends also fails (remove it). Every new register therefore ships with its links and lists in the same PR. Fixing a baseline item is a PR that deletes its line.

No behaviour change, no migration, no permission change. Reuses the register_links catalogue and the list catalogue as they are.

## Table links and written reasons (follow-up)
- `untyped_ref` now also counts a field as typed when an active `register_table_links` row (the picker for clusters, company contacts and site documents, migrations 1088 and 1089) covers it. Six baseline entries were removed: rf_design.cluster_link_id, rf_design.site_owner_contact_id, rf_design.hld_doc_id, rf_design.frequency_license_doc_id, acquisition.owner_contact_id, meetings.minutes_doc_id.
- `apps/api/test/fixtures/links-settings-reasons.json` holds offenders accepted on purpose, each with a written reason of 40+ characters (not debt, so not in the baseline): contract_boq.boq_no (the line's own key), warranty_dlp.serial_no (a plate value), and the system lists AbsenceKind, PlanItemType and SiteStatus (they type a screen table column, not a register field). A reason whose entry no longer offends also fails, and an entry cannot sit in both files.
- Still in the baseline with a named owner: deliverables.acceptance_record_id (typed when #967 and #1766 land) and contract_boq.warehouse_item_id (a table-link source for warehouse items, separate PR).
No migration, no permission change, no contract change. Reuses register_links, register_table_links and the list catalogue as they are.

## Name heuristic (REG-PROP-10)
- `untyped_name_ref` adds the name side of the reference rule: a text field called `contractor`, `supplier`, `company`, `party`, `owner`, `landlord`, `stakeholder`, `vendor`, `client` or `tenant` (whole word) is a reference written as a name, and follows the same ratchet: new offenders fail, accepted offenders live in `fixtures/links-settings-reasons.json` with a written reason of 40+ characters.
- Seeded baseline debt: gecol.contractor, invoices.supplier, warehouse.order_contractor (a typed supplier/contractor link replaces the name in its own PR, which then removes the line).
- Codes ending `_id`/`_no` are excluded (already judged by `untyped_ref`), so a field is never in two categories.
No migration, no permission change, no contract change. Reuses register_links, register_table_links and the list catalogue as they are.
