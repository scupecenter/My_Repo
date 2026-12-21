# Standard dialog frame (N-018)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

FormDialog got four additive props: submitTestid, errorTestid, danger, description. Dialogs that keep their own reason field pass withReason false. Moved: RejectDialog, AdminApproveDialog, Matrix (2), Reconciliation (resolve and apply), Register column lock, DocSlots suggest. Left as they are: TemplateMapping (extra Test button), TemplateUploadDialog and SitesBulkEdit (multi-phase). Test: components/dialogFrame.test.tsx.
