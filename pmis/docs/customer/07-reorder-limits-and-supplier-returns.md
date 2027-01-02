# Reorder limits and supplier returns

1. Warehouse > Reorder limits: a System Admin (or a delegate of warehouse items edit) sets, per item, the level under which the item is flagged "Below reorder" and the quantity to reorder. Only the available stock counts; quarantined stock does not. Every save needs a reason and is audited. "Only items at or under the level" shows the ones to order.
2. Warehouse > Supplier returns: after stock leaves quarantine with the "returned to supplier" exit, record the return here (item in quarantine, quantity, supplier, reason). It gets a number (RMA-00001...). When the supplier answers, set Replaced, Credited or Rejected, then Close. A closed return does not change.
3. This page only tracks the return. It never changes stock: stock moves only through the existing quarantine exit, which L2 approves.
4. Who can: reading needs the Warehouse view; recording and moving a return needs the Warehouse create right; limits need the System Admin or a delegate of warehouse items edit.
