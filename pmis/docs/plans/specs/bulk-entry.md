# Spec: bulk approve, count preview, select all matching

- ui.features section `bulk_entry` { approve_selected, preview_counts, select_matching }, default true.
- Register list bulk bar: approve (BulkConfirmDialog), preview line in the void dialog (RejectDialog `hint`), select all matching (loads pages up to ALL_CAP).
- Each record uses `useRecordOp` (approve / void) as the record drawer does.
- Tests: API (section saved and validated), Settings page, void preview on the register list.
