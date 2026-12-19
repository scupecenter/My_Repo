# Links and Settings CI guard

Rule (Ahmed, 2026-11-29): every register is fully linked to related registers and entities, and every list, option and config is editable in Settings. This guard keeps that true after the open PRs merge.

What it checks (API test, reads the migrated database):
1. `no_links`: an enabled, active register with no `register_links` row as source or target.
2. `inline_options`: an active `list` field whose options are typed in the field (an array) with no list catalogue.
3. `untyped_ref`: an active, not derived `text` field whose code ends in `_id` or `_no` and is not a declared link field.
4. `orphan_list`: an active list catalogue that no register field, no child_list column and no template task field uses.

Ratchet: `apps/api/test/fixtures/links-settings-baseline.json` holds the offenders known when the guard was added. A new offender fails; a baseline entry that no longer offends also fails (remove it). Every new register therefore ships with its links and lists in the same PR. Fixing a baseline item is a PR that deletes its line.

No behaviour change, no migration, no permission change. Reuses the register_links catalogue and the list catalogue as they are.

## Table links and written reasons (follow-up)
- `untyped_ref` now also counts a field as typed when an active `register_table_links` row (the picker for clusters, company contacts and site documents, migrations 1088 and 1089) covers it. Six baseline entries were removed: rf_design.cluster_link_id, rf_design.site_owner_contact_id, rf_design.hld_doc_id, rf_design.frequency_license_doc_id, acquisition.owner_contact_id, meetings.minutes_doc_id.
- `apps/api/test/fixtures/links-settings-reasons.json` holds offenders accepted on purpose, each with a written reason of 40+ characters (not debt, so not in the baseline): contract_boq.boq_no (the line's own key), warranty_dlp.serial_no (a plate value), and the system lists AbsenceKind, PlanItemType and SiteStatus (they type a screen table column, not a register field). A reason whose entry no longer offends also fails, and an entry cannot sit in both files.
- Still in the baseline with a named owner: deliverables.acceptance_record_id (typed when #967 and #1766 land) and contract_boq.warehouse_item_id (a table-link source for warehouse items, separate PR).
No migration, no permission change, no contract change. Reuses register_links, register_table_links and the list catalogue as they are.

## Gap 9: the five code-only lists (ActionStatus, CompletionStatus, DeliveryScenario, MemberRole, StaffStatus)
Read against the migrations: ActionStatus (meetings action_items_list), MemberRole (procurement members) are used by a column of a `child_list` field, and CompletionStatus by `template_task_fields.list_catalogue` (0068). The orphan_list check only looked at `register_fields.list_catalogue`, so it called them orphans although they are in use. The check now also reads the columns of active child_list fields and the template task fields (the same two places the catalogue deactivation guard already reads), so those three leave the baseline.
DeliveryScenario (read by the new-site screens and the site workflow) and StaffStatus (agreed list, no consumer yet) get a written reason in `fixtures/links-settings-reasons.json`. Baseline orphan_list: 5 to 0. Every one of the five stays a list catalogue with its values, labels and order editable in Settings > Registers > Lists; nothing is hidden or deleted.
No migration, no table, no key, no grant, no contract change. Stacked on #2015 (`feat/links-guard-untyped-reasons`).
