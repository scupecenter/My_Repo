# Standard dialog frame (N-018)

Status (checked against main 2026-12-04): a dialog-frame test exists (`apps/web/src/components/dialogFrame.test.tsx`); the component was not found by name. Built status not confirmed.

FormDialog got four additive props: submitTestid, errorTestid, danger, description. Dialogs that keep their own reason field pass withReason false. Moved: RejectDialog, AdminApproveDialog, Matrix (2), Reconciliation (resolve and apply), Register column lock, DocSlots suggest. Left as they are: TemplateMapping (extra Test button), TemplateUploadDialog and SitesBulkEdit (multi-phase). Test: components/dialogFrame.test.tsx.
