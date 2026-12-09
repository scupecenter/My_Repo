# My Work bulk actions (UX-2, part 2)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

No migration, no endpoint, no setting of its own: it uses `triage.bulk_confirm` (0945).

- **Checked first**: My Work had no row selection. Approvals has its own bulk (`POST /approvals/bulk`). The single-task calls exist: `POST /tasks/{id}/{claim|release|start|submit}`, `PATCH /tasks/{id}` (planned date), `POST /tasks/reassign`.
- **New**: a checkbox on each row and group heading, `components/MyWorkBulk.tsx`. One call per ticked task to the existing endpoint with the task's own version, so the server applies every rule per task; refusals are counted, nothing is forced. Confirmation through `useBulkConfirm` above the Settings limit.
- **Assignee**: the existing reassign call (scope task, decision reassign, a reason). It needs the reassign right and an eligible holder; the server refuses the rest.
- **Not built**: bulk review, approve or reject here (Approvals has them), an edit of due dates other than the planned date, any new permission.
- **Tests**: `myWorkBulk.test.tsx`.

## Done (verified 2026-12-09)

- components/MyWorkBulk.tsx
- pages/myWorkBulk.test.tsx
- useBulkConfirm (components/BulkConfirm.tsx)
- reuses the existing single-task endpoints, no migration of its own (none found, as specified)
