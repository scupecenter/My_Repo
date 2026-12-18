# Goods receipt checked against the Procurement order (WH-2)

- Off by default. A System Admin turns it on in Settings > Registers > Receipt check. Every save needs a reason and a step-up, checks the version (If-Match) and is written to the audit log.
- While it is on, a Procurement order in the register drawer shows an Order lines panel. A draft order (state `entry`) can set its lines: item from the Warehouse items, quantity, unit and name, at most 40 lines, no item twice. Every save needs a reason and the version, and is audited. An order in review or approved is history and is never rewritten, so its lines are read-only.
- A posted receipt (a Warehouse PL record that names the order through `procurement_order_id`, migration 180) shows a Receipt check panel: ordered, received and open per line, and the order status (not received, partially received, received, over received). Received comes from the approved PL lines; pending from the ones still in the flow. The status is derived, never stored.
- Over received shows a warning banner. Nothing is blocked: whether receiving more than ordered should ever be stopped is a product decision that stays with the owner.
- No new table: the lines live on the order version's `data.order_lines`, and the receipt side reads the existing PL records, so the history is the ordinary record history.
- Rollback: switch the setting off. The lines already saved stay on their order versions and the receipts stay ordinary PL records.
