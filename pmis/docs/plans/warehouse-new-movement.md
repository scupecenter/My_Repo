# Plan: Warehouse new movement screen

1. Hook `useCreateMovement` (api/warehouseMovements.ts) on the existing endpoint.
2. `NewMovementDialog` component; button on the Movements tab (Warehouse.tsx, 2 small edits).
3. EN and AR texts (`wh.mv_new*`, `wh.mv_type_*`).
4. Tests, spec, HANDOVER row, Arabic changelog fragment.
5. Scope taken over from #2927 (same row): the seven types (PL, OPEN, ADJ besides DN and RN), document number, procurement order, condition, reason, per-line approved quantity, condition and serial numbers; the pure `buildMovementBody` in api/warehouseMovements.ts. The create-right gate, the stock-error message and the single Movements list stay as built here.
