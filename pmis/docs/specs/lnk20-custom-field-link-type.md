# LNK-20 (gap 20): a custom field can be a link

## Problem
Custom fields (text, number, date, list, multi_list, yes_no, user, external_party, file) cannot point at another item. Registers have typed links; sites and tasks do not.

## Decision
New custom field type `link`. The field's `validation` names the target: `link_target` = `site`, `task` or `record`, and `register_key` and an optional `number_field` (the register field that holds the record number) for `record`. The value is the target's id as a string (`sites.id`, `task_instances.id`, or the logical record `entity_id`, as register link columns store it). Created by a System Admin (or a delegate of the custom fields) through the existing `POST /custom-fields`; nothing exists until one is created.

## Rules
- Saving a value checks the id exists and that the caller can read it (the check runs with the caller's row security). A record link must belong to the named register and be current.
- A link field must name its target; the keys are refused on any other type. The target of an existing field is not changed by this PR beyond its validation edit.
- Display: the site page shows the label as a link to the target (site page, the task's site page, the register record). A target the caller cannot read, or that is gone, shows the bare id. The label is looked up with the caller's rights.
- Nothing is blocked and nothing is created or changed on the target. Existing values are untouched.

## Where it shows and how it is written
- Site page and register-record screens (custom fields of a register): the label as a link, the bare id if unreadable or gone. The record form has a lookup box: type a Site ID, `SITE-ID:TASK-CODE` or the record number (when `number_field` is set), or paste an id; it is looked up and stored as the id. Nothing matches, or several match: the box says so and nothing is stored.
- Import (templates): a link cell may hold the same texts or an id. Resolved with the uploader's row security. No single match is a row error `link_not_found`; nothing is guessed.
- Task instances have no custom-field screen today, so there is nothing to show there; their link values are checked and stored like any other.

## Migration
4580, additive: enum value `link`, `custom_check_value` and `admin_save_field` patched in place by text anchor (RAISE if missing), two read functions `custom_link_json` and `custom_link_resolve`. API: `GET /custom-links/label` and `GET /custom-links/find`.
