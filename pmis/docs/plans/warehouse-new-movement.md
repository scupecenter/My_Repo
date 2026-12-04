# Plan: Warehouse new movement screen

1. Hook `useCreateMovement` (api/warehouseMovements.ts) on the existing endpoint.
2. `NewMovementDialog` component; button on the Movements tab (Warehouse.tsx, 2 small edits).
3. EN and AR texts (`wh.mv_new*`, `wh.mv_type_*`).
4. Tests, spec, HANDOVER row, Arabic changelog fragment.
5. Not in this PR: lines with serial numbers, PL/OPEN/ADJ.
