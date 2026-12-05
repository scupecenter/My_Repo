# PR 2090: unlink and re-link a written name (DI-9, re-land on current main)

Status: built. Web only. No migration, no contract change, no new permission.

## Problem
In Settings > Template mapping, a name that a file import wrote (a site, contractor, person, region or role alias) could be edited but not switched off. A wrong link stayed active and files kept matching it.

## Change
- Each alias row has an "Unlink" button. It opens the edit form with the alias switched off (`is_active: false`) and a note that saving stops files from matching it, that nothing is deleted and that the change is audited. A reason is required, as for any alias edit.
- A switched-off alias shows struck through and greyed. Its button reads "Link again"; saving with a target re-activates it.
- The form now carries `is_active` from the row instead of always sending `true`, so editing a switched-off alias no longer turns it back on by accident.
- The mock handler accepts and stores `is_active`.
- New strings: `tmap.unlink`, `tmap.relink`, `tmap.unlink_note` in EN and AR (3 each).

## Decisions
- Unlink uses the existing `PUT /import-aliases` path and the existing right. No new route, no new permission, nothing is deleted, so the audit row of the edit is the record.
- "Re-match" is the same form with a target and `is_active: true`.

## Not done
- No bulk unlink and no undo button beyond "Link again".
- No change to how the match engine scores candidates.

## Tests
`apps/web/src/pages/masterImport.test.tsx`: unlink a name, see the note, give a reason, save, and the row shows struck through.
