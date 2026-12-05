# AH-06: warehouse received against contract quantities as project-weight factors (Settings side)

Decision (gsdn-data-model-decisions, project weights): the warehouse factors of the project weights are the received quantities against the contract quantities (BTS sectors, P2P microwave, CPE), linked to the stores.

## Found on main (reused, not rebuilt)
- Migrations 543 / 589 (PR #458): measure-rule method `warehouse` (`{"method":"warehouse","warehouse":<progress code>,"central":true}`); `dash_build_items` computes posted receipts over the contract quantity of the active warehouse items with that `progress_item_code`; `weight_set_errors` checks the code at publish; the draft Project Status set v2 wires BTS, PTP, CPE, Battery, Cabinet, Router and Core server.
- Contract quantity: `warehouse_items.contract_qty` (kept by the Contract Quantities register), `progress_item_code` on the item.

## Gap
The Settings measure-rule editor (`measureRule.ts`, `MeasureRuleEditor.tsx`) knew only none / tasks / register. A warehouse rule showed as a legacy rule and was rewritten as "none" on the first edit, so the link to the stores was lost and a new warehouse factor could not be configured from Settings.

## What changes (web only, no migration)
- `measureRule.ts`: method `warehouse`, field `warehouse`, serialisation in the server shape, error `no_warehouse`.
- `MeasureRuleEditor.tsx`: the method option, the progress-code input and the project-wide checkbox. en and ar strings. CHANGELOG.
- Test: `measureRule.test.ts` (parse, round-trip, the empty-code error, trimming).

## Not changed
No migration number used, no table, trigger, permission key, grant or RLS. Publish validation stays in the server.
