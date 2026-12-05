# Bulk link and link columns in the upload (R3-31, LH-16)

Status: built (migration 1102, contract 0.15.1102).

Reuse: the link catalogue `register_links`, the picker rules of `register_link_options` (current record, target state and type, the link's filters, the caller's regions), `register_link_label`, the bulk edit loop of the register list (`runBulkSet`), and the staging function of the data upload (`imp_stage_register_row`, patched in place like 0642).

Added: `imp_link_resolve(register, data)` (read only: label to id, or a cell error), the call in the staging function before the values are cleaned, `BulkLinkDialog` with a preview and a result line.

Choices: one mechanism for both, so a link behaves the same on a form, in bulk and in an upload. Several matches are an error, never a guess. Unlink is clearing the field, saved like any edit.
