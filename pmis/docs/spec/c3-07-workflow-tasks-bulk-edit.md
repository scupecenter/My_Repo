# C3-07 Workflow Studio: bulk edit of tasks in the table view

Status: built in this PR (web only; uses the existing `PATCH /workflow/versions/{v}/tasks/{task}`). Source: deep review area 3, C3-07 (verdict: execute; wire the built hook, do not delete it).

## Requirement
`useBulkTaskPatch` ("bulk edit of tasks, the table view") had no UI. The Workflow Studio task list now has a bulk edit.

## Decisions
- Settings > Workflow > Editor, Tasks list: a checkbox per row and a select-all for the rows shown (after search and filters). With rows selected a bar appears: Counts toward the milestone (yes, no, no change), Active (yes, no, no change), Move to milestone (no change by default; disabled where the structure is frozen, as the single edit is). "Apply to selected" asks one reason, then the same change goes to every selected task, one write after the other with the ETag the previous answer returned. It stops at the first refusal and says how many were done.
- Same rules as the single edit: the server decides (draft only for a move, step-up, structural freeze, dependants block a deactivation, master-impact confirmation). Nothing new is allowed. Disabled for a user who cannot edit. Not offered while edits wait in the table (save or discard them first), so two kinds of unsaved change never mix.
- No new permission, endpoint, migration or setting.
- Excluded: names, SLA, weight and order stay edited in the cells (they already save as one batch with "Save all").

## Verification
`studioLists.test.tsx` (new test: select two tasks, apply "counts toward milestone: no", one reason, both change); studio, studio S4 and lists tests pass. Rollout: web only; revert the PR to undo.
