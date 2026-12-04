# Wide table and Documents grid on TableKit (N-019)

Status (checked against main 2026-12-04): not determined. This file names no identifier or path that can be checked in code; read it as a record of the decision or analysis.

Scope done: pin offsets in WideTable (num and site columns) and pin plus rowPad in DocumentsGrid. Not done: tracks (CSS grid rows), because both screens need colspan and rowspan group headers that a grid row cannot express; moving them would be a rewrite and risk the totals row of #619. Test: components/tableKitUse.test.ts. WideTable keeps its own tighter padding (py-0.5/1/1.5) to avoid a visible height change.
