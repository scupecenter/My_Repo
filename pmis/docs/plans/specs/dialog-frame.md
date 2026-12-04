# Standard dialog frame (N-018)

Status (checked against main 2026-12-04): not determined. This file names no identifier or path that can be checked in code; read it as a record of the decision or analysis.

FormDialog got four additive props: submitTestid, errorTestid, danger, description. Dialogs that keep their own reason field pass withReason false. Moved: RejectDialog, AdminApproveDialog, Matrix (2), Reconciliation (resolve and apply), Register column lock, DocSlots suggest. Left as they are: TemplateMapping (extra Test button), TemplateUploadDialog and SitesBulkEdit (multi-phase). Test: components/dialogFrame.test.tsx.
