# Landed cost: operation

- Turn on: Settings > Columns > Warehouse > Landed cost. Pick the method, the cost kinds and the currency. A System Admin saves with a reason.
- Weight method: set `unit_weight_kg` per item (PUT /warehouse/items/{id}/weight). A line without a weight shows as incomplete.
- Costs: choose a shipment (parent receipt), add cost lines, link an invoice of the same order if there is one, save. Use Recalculate after order prices, parts or weights change.
- Manual unit cost: type it on the line. It is kept by every recalculation. Empty clears it.
- Turn off: values stay; no cost can be saved and nothing recalculates.
- Rollback: set enabled to false. The table and columns stay empty or unused.
- Posting: tick 'Use landed cost for item cost and stock value' to value stock at the landed cost. Off keeps the order price; the landed cost still shows beside it.
- Finance: the Orders panel shows landed cost against the BOQ price and the invoices of the order.
