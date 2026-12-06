# Standard dialog frame (N-018)

FormDialog got four additive props: submitTestid, errorTestid, danger, description. Dialogs that keep their own reason field pass withReason false. Moved: RejectDialog, AdminApproveDialog, Matrix (2), Reconciliation (resolve and apply), Register column lock, DocSlots suggest. Left as they are: TemplateMapping (extra Test button), TemplateUploadDialog and SitesBulkEdit (multi-phase). Test: components/dialogFrame.test.tsx.
