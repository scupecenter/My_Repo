# N-077 Editable risk matrix

Status: built (web only, no migration, no API change, contract 0.15.812).

## What
The Risks register gets a Matrix view in its View menu: a 5 x 5 grid, probability on the rows (5 on top) and impact on the columns, each risk shown in its cell with the band colour of the dashboard risk matrix. A risk dragged to another cell is re-rated: probability and impact are saved together through the normal record edit (`PATCH /registers/{key}/records/{id}` with If-Match), with an undo for 8 seconds. Alt plus an arrow key moves a focused risk one cell for keyboard users. Risks without a valid rating wait under the grid and can be dropped into a cell to rate them.

## Rules (nothing new)
- Offered on any register that has number fields `probability` and `impact`, which is the Risks register.
- No new permission, no new setting. The move needs `edit` on the record, an unlocked record (or a System Admin), and unlocked, writable probability and impact fields. The server still decides and its refusal is shown as the usual error.
- The derived risk score and level (A2) follow the new rating on read; nothing else is stored.
- The bands are the dashboard bands (`apps/web/src/lib/riskBands.ts` mirrors `RISK_BANDS` of the API rules).
- The view shares the register filters and the saved views like the board and the pivot.

## Code
`web/src/components/RegisterRiskMatrix.tsx`, `lib/riskBands.ts`, the layout list in `RegisterViews.tsx`, the view and `rateRisk` in `pages/Register.tsx`, EN and AR keys `riskmx.*` and `view.matrix_hint`. Test: `RegisterRiskMatrix.test.tsx`.
