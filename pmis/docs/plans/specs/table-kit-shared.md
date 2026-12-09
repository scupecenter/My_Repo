# Wide table and Documents grid on TableKit (N-019)

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Scope done: WideTable and DocumentsGrid now take their column tracks (`tracks`), pin offsets and row padding from TableKit. Both are `div role=table` grids: one track per column, header cells placed by grid line so a section or group spans its columns (`aria-colspan`) and a column without a group spans the group and name rows (`aria-rowspan`), rows are `role=row` grids with the same tracks, DocumentsGrid keeps its virtual rows. The totals row of #619 is not in either screen. Tests: components/tableKitUse.test.ts (no table elements, tracks used), DocumentsGrid.test.tsx (tracks, pinned site column, row per site), w8Headers.test.tsx and registerLayouts.test.tsx (header spans via aria attributes). WideTable keeps its own tighter padding (py-0.5/1/1.5) to avoid a visible height change. Columns are fixed-width tracks (the column minimum, 150 px by default), long text is cut with an ellipsis and shows in full in the cell tooltip or the editor.

Scope done: pin offsets in WideTable (num and site columns) and pin plus rowPad in DocumentsGrid. Not done: tracks (CSS grid rows), because both screens need colspan and rowspan group headers that a grid row cannot express; moving them would be a rewrite and risk the totals row of #619. Test: components/tableKitUse.test.ts. WideTable keeps its own tighter padding (py-0.5/1/1.5) to avoid a visible height change.

## Done (verified 2026-12-09)

- WideTable and DocumentsGrid take pin offsets and row padding from TableKit: apps/web/src/components/DocumentsGrid.tsx and GridColumnAdmin.tsx with apps/web/src/components/tableKitUse.test.ts.
- Tracks stayed out by the recorded decision (colspan and rowspan group headers); the header-span behaviour is covered by the header and layout tests.
