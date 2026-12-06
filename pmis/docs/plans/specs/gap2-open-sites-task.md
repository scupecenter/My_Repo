# Add a task to the open sites (GAP-2)

Status: built. No migration, no contract change (the `add_to_open_sites` flag already exists in the API schema and in `admin_wf_task_insert`).

## What it is

A task added to the published workflow version now reaches the open sites from the Studio. The add-task form offers
"Also add the task to N open sites (otherwise it applies to new sites only)" — on by default, uncheck to opt out.
Unchecked, the task applies to new sites only, as before.

## Why the checkbox alone was not enough

The registers review (§4.5, GAP-2) found the Studio hardcoded `add_to_open_sites: false` and the API defaulted it to
false, while the i18n string existed unwired. Wiring the checkbox alone would still have fixed nothing: the Studio
only ever inserted tasks into **draft** versions (`edit = canEdit && isDraft`), and on a draft the preview's
`open_sites` is always 0 — the checkbox could never render, because the database only propagates on a published
version (`admin_wf_task_insert`, 093:104-106). So this PR also lifts the draft-only gate for **task inserts only**:
the database was designed for it (B8: `admin_wf_task_create` takes "a draft or a published version", 089:16), and
the API documents the flag as "published version only".

## Rules

- Task inserts are allowed on a draft and on a published version (new `Can.insertTask = canEdit && !frozen`).
  Milestones and gates stay draft-only (`struct`); the structural freeze still blocks the add menu, as today.
- The option is shown only on a published version with open sites (`open_sites > 0` from the insert preview); on a
  draft it is hidden and the insert behaves exactly as before.
- Default is ON for published versions: the checkbox starts checked. The API default stays `false` — the flag is an
  explicit opt-in for programmatic callers; the user-facing default is what changes. The database still gates the
  propagation on `w.status = 'published'`, so sending the flag for a draft is a no-op.
- All existing safety gates stay: the `task_definitions` create/edit grant, the reason, the ETag, and the B8
  master-impact confirmation during the parallel run. The new task starts locked on each open site and is released
  where everything before it is done (093:107-114, unchanged).
- Correction to the review: the i18n string lives under `wfe`, not `studio` — the key is `wfe.add_open_sites`
  (`en.json:7977`, section `wfe` at 7724). No string was added or changed.

## Web

- `StudioAdd.tsx` (AddTask): the checkbox (`studio-add-open-sites`) with `t('wfe.add_open_sites', { count })`; the
  insert preview now runs even with no predecessors/successors, so the open-sites count is known when the form opens
  (read-only; the chain display still waits for a chain). The submit sends the checkbox value instead of `false`, and
  the submit button is gated on `can.insertTask` instead of `can.edit` (task form only).
- `Studio.tsx`: the Add-task menu item and the tree's add-task row use `insertTask`; milestones/gates still use
  `struct`. `wf/model.ts`: `Can` gains `insertTask`.

## Tests

`studio.test.tsx` (adds a task on the published version, GAP-2): with no draft the Studio opens live version 1;
the Add-task menu item is enabled; the checkbox is present, checked by default, labelled with the preview's 12 open
sites, and toggles; submitting adds the task. The existing draft tests are unchanged (the checkbox is hidden on a
draft; the flag sent there is a database no-op).
