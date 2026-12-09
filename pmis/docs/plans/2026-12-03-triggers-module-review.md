# Triggers, module by module: warehouse, QC, finance, daily plan, kanban (read-only findings)

Row: TRG-PROP-10 (gap C10 of the triggers deep review). Read against main f0b74ce95 (migration files cited as `NNNN_name:line`). Nothing here is built or switched on. Companion to the backbone design (`2026-12-02-triggers-automation-backbone-design.md`, PR #2172).

Marker: [V] = read in the migration text named next to it.

## 1. What the review asked

Per-module triggers were not yet read one by one: finance hub, warehouse, QC `z_qc_record_moved`, daily plan, kanban. The question for each: which database trigger exists, which event wakes it, what it writes, and whether it opens work (a task, a draft, a notice) or only keeps data valid.

## 2. Result in one table

| Module | Trigger | Event | Effect | Opens work? |
| --- | --- | --- | --- | --- |
| Warehouse | `z_wh_on_state` (0026:499, function text last set in 0067:260) [V] | `register_records.state` changes | Movement follows the record: approved -> posted (stock, serials, site quantity, quarantine-exit audit row); voided -> cancelled (reservation released). Only when the movement is still `pending`. | No. It moves stock. No notice, no task, no draft. |
| Warehouse | `b_wh_doc_no_lock` (0053:431) [V] | insert or update of `data` | Guards the document number once set. | No. |
| Warehouse | `b_wh_order_rules` (0181:55, function text last set in 0320:10) [V] | insert or update of `data`, `state` while in entry | Validates the Procurement order a receipt, delivery note or return note names (approved, active, same site, caller may see it) and rebuilds `pr_no`, `po_wo_no`, `order_contractor` from it. A stock adjustment refuses an order. | No. Validation and derived fields only. |
| Warehouse | `a_reg_backstop` on `wh_movements` and `wh_movement_lines` (0026:195-196) [V] | any write | Refuses writes that do not come through the register door. | No. |
| Warehouse | `p4a_sync_as_built_types`, `reconcile_as_built_type_lists` on `warehouse_items` (0062:458, 0064:71) [V] | item insert, update, delete (statement level) | Keeps the as-built type lists in step with the item catalogue. | No. |
| QC (Quality snags) | `qc_record_submit_gate` (0056:1309) [V] | `entry` -> `in_review`, `in_approval` or `approved` of a Quality snag record | Refuses submit without a Stage that gives a stream, or without an active severity. | No. Validation. |
| QC (Quality snags) | `z_qc_record_moved` (0056:1377) [V] | state becomes `approved` or `voided` of a Quality snag record | Approved: `qc_link_from_record` creates or updates one QC snag (idempotent per entity), then notifies the entry level (`snag_raised`). Voided with no current version left: the snag, if not closed, is cancelled with an audit row. | Yes, one action: an approved snag record opens a QC snag and a notice. It is the only trigger in this review that opens a record. |
| Finance (invoices) | `b_invoice_links` -> `invoice_links_rules` (0407:80) [V] | insert or update of `data`, `state` while in entry | Checks `procurement_record_id` (approved Procurement record the caller may see, same site) and `supplier_party_id` (active company), and fills `supplier` from the company when empty. | No. Validation and fill. |
| Finance (advances) | `b_fa_advance_link` -> `fa_advance_link_rules` on `financial_advances` (0407:39) [V] | same | Same kind of link check for advances. | No. |
| Finance hub | none of its own | | The hub (GR-7 controls card, budget cost, 3-way match) is derived and read only. The only triggers touching it are the settings guards `b_settings_finance_budgets*` (0673:100-104) and `b_settings_dash_finance*` (0307:27-31) [V], which refuse a write to a guarded key outside its admin door. | No. |
| Daily plan | `daily_plans_triage_default` -> `dp_triage_default` (0567:65) [V] | insert of a plan day | A new plan day with no triage state gets `pending`, so it enters the triage queue. | Indirectly: it puts the day in a queue a person works. No notice. |
| Daily plan | `b_settings_dp*` (0149:935-939) [V] | settings write | Guard of the daily-plan keys. | No. |
| Kanban (sites board) | `b_settings_kanban_wip*` (0118:88-92) [V] | write to `kanban.wip_limits` | Guard: the key changes only through `admin_set_kanban_wip_limits` (reason, audit, If-Match). The WIP limit is a warning on the board only. | No. |

## 3. Findings

1. Of the module triggers read, one opens a record (`z_qc_record_moved`). Every other trigger validates, fills, guards or moves stock. This matches the backbone design's gap 4: a notice or a data rule never carries an action.
2. `z_qc_record_moved` is the working model for the backbone: event on `register_records.state`, action drafted by a definer function, idempotent per entity, audit row on every path, and a `needs_review` audit row (`snag_link_needs_review`) when it cannot link (no site, no stream, no snag type, no author). A generic rule engine should keep exactly these four properties.
3. Warehouse posting (`z_wh_on_state`) returns silently when the movement is not `pending` and writes no audit row for a plain receipt, issue or return. Only a quarantine exit posts an audit row (`warehouse_quarantine_exit_posted`). Posted stock moves of the other kinds are traced by the movement row itself (`posted_at`, `version`) and not by the audit log. This is a visibility gap, not a defect.
4. The finance hub has no trigger, so nothing opens work from a budget, a match or an invoice change. The 3-way match flags are read at view time. A flag that should open a task or a notice would need a new event source (the daily job or a rule), as in the backbone design section 4.
5. Daily plan and kanban triggers are data guards. A WIP limit is a warning only, so nothing reacts when a column goes over it.
6. Settings guards (`settings_guarded_keys`) are the same function on four modules: the key changes only through its admin function. That pattern is safe and needs no change.
7. No trigger in these modules writes to another module except through a named definer function with an audit row. No cycle is possible between the triggers read here (each acts on its own tables, or on `snags` from the Quality register).

## 4. What this changes in the backbone design

- The "one rule = event + condition + action" shape fits `z_qc_record_moved` unchanged, so it can be re-expressed later as a rule without a behaviour change. Not proposed now.
- The two events missing for these modules are a warehouse event (posted, cancelled) and a finance event (match flag raised). Both would be additions to the event list in section 4 of the design, each off by default.
- Nothing in this review needs a new table, role, permission key or grant change.

## 5. Not read here

Triggers on tables outside the five modules (422 `CREATE TRIGGER` lines exist across all migrations; the other modules are covered by the backbone design's table of eight engines). The per-register submit and approve triggers of the workflow engine are read in the backbone design, not here.

## 6. Method

`git grep` of every `CREATE [OR REPLACE] TRIGGER` line in `apps/api/prisma/migrations` at main f0b74ce95, then the latest function text for each trigger of the five modules (a later migration that replaces a function wins; `wh_on_state` 0067 over 0053 over 0026, `wh_order_rules` 0320 over 0181). No code was run.
