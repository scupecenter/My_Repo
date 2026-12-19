# Plan: warehouse inbound chain P2 + P3
1. Migration 3250: setting, variants table (closed), packs table, line and serial columns, helpers (SSCC, retro, serial box), packing writer, in-place patch of wh_create_movement and wh_on_state, variants functions, shipment view.
2. API: warehouse-inbound packing service and controller, line schema of POST /warehouse/movements, line read adds variant_code and packs. Contract 0.15.3250.
3. Web: Settings > Columns > Warehouse card (switch, retro, pallet types, shipments). EN and AR.
4. Tests: wh-packing.test.ts, WhPacking.test.tsx.
5. Next: variant editor on the item screen, pack fields on the receipt form, import mapping through item-lookup.
