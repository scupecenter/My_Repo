# Note type in Site Master columns and task inputs (E12 follow-up)

Migration 1110 (contract 0.15.1110). `note` is added to `template_task_fields.field_type` and `master_columns.value_type` (CHECKs), and to every function that lists text, number, date, list, yes_no (patched on the live definitions). `wf_note_mentions(task, label, body, mentions)` notifies with `x_user_can_read(user, 'sites', task region)`, the check of `wf_add_comment`; no new visibility logic.
API: `cellInput` returns `input_type: note`; `WorkflowService.saveEntry` notifies changed note inputs after the save; `TaskRegisterField.format` marks a register note field; the mapping and column enums accept `note`.
Web: `NoteInput` is exported and used by the wide table cell editor and the task panel register fields; type selects in Template mapping and Studio columns.
