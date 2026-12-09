# Dialog batch 2 on FormDialog

Status: draft. No migration, no contract change. Web only.

More dialogs move onto the shared `FormDialog`, and the component grows the props those dialogs need.

## What it does

- `FormDialog` gains `ids`, `reasonLabel`, `reasonError` and `minReason` (default 3), and takes both the older test-id props and the submit/error testid props, so callers migrate without breaking their tests.
- Batch 2 dialogs on the shared component: Matrix, Issue map (IssueTaskMap), SLA tasks (SlaTasksPanel) and Dashboard share (DashboardShare), plus AdminApproveDialog, BulkSetFieldDialog and RejectDialog.

## Out of scope

- Changing any dialog's own fields or submit behavior.
- Dialogs in later batches.
