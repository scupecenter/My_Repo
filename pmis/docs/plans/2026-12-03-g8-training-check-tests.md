# G-8 (b): tests for the copy and Matrix paths

The training check runs through one helper (`training-check.ts`) on bulk assign, assignment copy and Matrix save. Bulk assign had a test; copy and Matrix did not. Added: `assignments.test.ts` (copy: preview never held back, 409 `training_warning`, then `training_ack`) and `matrix.test.ts` (Matrix save: 409, then `training_ack`). Both restore the setting to the fresh-install state so no other file meets the check. No code, migration or contract change.
