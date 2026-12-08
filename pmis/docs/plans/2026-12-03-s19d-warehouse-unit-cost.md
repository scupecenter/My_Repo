# Plan: warehouse item unit cost (S19 stage 2c)

1. Migration 2782 and mirror: two columns with checks, `admin_save_warehouse_item` and `wh_item_json` carry them, validation of range and of an active listed currency.
2. API: `warehouse.service.ts` passes both fields; contract 0.15.2782.
3. Web: two form fields, a Unit cost column through the shared money formatter; English and Arabic wording.
4. Tests: web `warehouse.test.tsx`, API `warehouse-item-cost.test.ts`.
5. Not in this change: stock value, conversion between currencies (stage 3).
