# Per-user field defaults (E11)

Status: built (migration 0949, contract 0.15.949).

## What already exists
Personal record templates (0741): a person saves the plain values of a record under a name and starts a new record from one. Column defaults of the register (admin, "prefilled" marks).

## The gap
Starting from a template is a manual step every time.

## What this adds
- `user_record_templates.is_default` with a partial unique index (one active default per person and register); `record_tpl_set_default(id, on)`; `record_tpl_archive` clears it; `record_tpl_json` shows it.
- `POST /record-templates/{id}/default` `{default: boolean}`, the caller's own templates only.
- The new-record form applies the default once without marking the form changed. "My default" and "Use for new records" controls.
- Settings > Interface > Field defaults: section `field_defaults` of `ui.features` (switch, on).

## Choices
- Built on the existing templates, no second store of defaults.
- Fills the form only. No right, field rule or value check changes.
- The patch of the guarded setting uses anchors that survive other sections added after `unsaved_guard`.
