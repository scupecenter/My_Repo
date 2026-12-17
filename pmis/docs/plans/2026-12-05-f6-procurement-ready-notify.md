# F6: procurement-approved ready-notify for every procurement-linked register

Deep review 2026-12-05, area 4 (triggers), row F6, verdict ينفذ except grid power (يبقى, parked on owner decision Q56). Finding (the optical-fiber ready-notify trigger of 0174, folded into `p4b_contractors_on_approved` by 1369): the ready-notify existed for optical fiber only; the other 11 procurement-linked registers (warehouse, issues, quality, dismantle, car_dispatcher, financial_advances, invoices, change_control, meetings, the grid-power register, contract_boq) got no signal that their work can start when a procurement order of their site is approved. Grid power is excluded: 0174 records that grid power has no procurement scope (Q56): its flow is a separate decision.

## What changes

One migration (5131, mirror `db/sql/5131_proc_ready_notify.sql` byte-identical), patching `p4b_contractors_on_approved()` in place (anchored on the 4216 ready-notify call, idempotent, same owner and rights). No new trigger: the budget of `docs/ops/trigger-budget.json` is unchanged. No table, grant, role, permission or default change.

On a procurement approval (the host fires only there), for every procurement-linked register of the list above minus grid power that is enabled and active and has no current, non-voided record for the site yet, the entry holders of the register row (`reg_entry_holders(key, region)`) get one `register_assigned` notice: "Procurement approved: <what> can be entered", worded per register (warehouse receipts, issues, quality inspections, dismantle work; the other registers get "<register name> data"), linked to the procurement record. The approver is not notified, as before. The optical-fiber branch keeps its own rule and its own message. A register that an enabled, unconditional 4216 ready-notify rule already covers for procurement approvals is skipped, so nobody is told twice (restacked on main in wave12 prep, where 4216 had made the old signal a Settings rule and replaced the host anchor this migration patches).

## Why this shape

- Same door, same pattern: the review asks for the 0174 pattern applied to the other registers whose entry waits on an approved order, and 1369 made `p4b_contractors_on_approved` the accumulating host for procurement-approval effects. A new trigger would spend the trigger budget 1369 just recovered.
- "No current record of the site" is the optical-fiber condition, generalized: the signal is "your work can start", so once the register holds any live row for the site it does not fire again for later orders.
- The register name in the message comes from `register_definitions.name_en`, so a renamed register reads right without a deploy.

## Tests

- the procurement test file gains the 5131 suite: a scope-CW approval notifies the warehouse entry holders once (kind `register_assigned`, linked to the order, register name in the title), never the approver, never the grid power row (Q56), and not again once the register has a record of the site.
- `pmis/apps/api/test/trigger-fold.test.ts` asserts the host carries the 5131 block (the fold pattern holds, no trigger added).

Migration number checked free against every open PR title on 2026-12-05 (5130 taken by the A1-18 build of the same review; main max 5067).
