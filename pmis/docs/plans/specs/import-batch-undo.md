# Import batch undo (DI-14)

The batch is `import_batches.id`. Rows (`import_batch_rows`) keep the diff (`{field: {old, new}}`), the target (register record, task, site draft) and the decision. Rows enter through the normal flows, so undo is never one silent revert.

Rule per row (decided by the tech lead, all through existing flows, no new permission):
- never entered, rejected or voided already: nothing.
- staged only: discarded with the batch.
- in review: withdrawn through the existing flow.
- approved update: a reviewed change restores the values from before (never silent).
- approved create: a reviewed change retires the record the import created.
- changed after the import, or no before values kept: left as it is and listed.
The batch becomes `undone` only when every row is withdrawn or its restore is approved.

Step 1 (this change, contract 0.15.926, no migration): `GET /import-batches/{id}/undo-plan` returns the plan row by row with counts, read only, same right and visibility as reading the batch. The data intake work (partial accept, wizard) builds on this batch id and plan.
Step 2 (next): the undo action that opens the withdraw / restore / retire requests.

Rollout: the plan covers the three row targets that exist today (register record, task, site draft); all rows of every template kind share the same table, so no kind is left out (3 of 3). The wizard and grid screens show the plan in step 2.

Registers adjusted: none. Reuses: import_batches, v_import_rows, ImportService.getBatch.
