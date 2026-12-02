# Personal record templates are tied to a real register (links and relations gap 25)

Migration 4283, contract 0.15.4283. No table, no column, no new right.

## What it is
`user_record_templates.register_key` was checked by its shape only. A template of an archived register stayed in the list, a retired field filled nothing and nothing said so, and a template could be saved for a register that never existed.

## What changed
- `record_tpl_save` refuses a register that does not exist or is archived: 422 `validation_failed`. The record form shows "This register no longer exists or is archived".
- `record_tpl_list` returns nothing for such a register. The templates stay stored and come back if the register is switched on again. Nothing is deleted.
- Each template carries `retired_keys`: the keys of its values that name a field of the register which is now retired (`register_fields.is_active = false`). When a person starts from such a template the form fills as before and a message names the retired fields.
- A key that is no field row at all is left alone (a base field of the form is not a row), so no value is dropped or reported wrongly.

## What did not change
The template is personal; using it only fills the form; the normal create checks every right, field rule and value. Limits (30 per register, 20 KB, unique names). Hide, never delete.

## Settings
None.

## Inventory (apply / skip)
| Part | Decision |
|---|---|
| Check the register on save | applied |
| Hide templates of an archived register | applied |
| Say which fields are retired | applied (`retired_keys` and a message) |
| Drop unknown keys from the stored payload or the list | skipped: a base field is not a field row, so unknown keys cannot be told from valid ones; a retired field is listed instead |

## Tests
API: unknown register refused (422); a template of a live register saves and lists with `retired_keys` empty; after a field is retired it lists `['gone']`; after the register is archived the list is empty, saving is refused and the template is still stored. Web: starting from a template with a retired key shows the message.
