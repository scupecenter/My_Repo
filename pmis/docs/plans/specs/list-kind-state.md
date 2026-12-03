# F3 state model: a kind on the list catalogue (FR-4, contract 0.15.4098)
Additive, web and API, one column. Off by default: every list stays kind `list`. No new table, route, role, policy, grant or permission key.

## What
- `list_catalogues.kind`: `list` (today) or `state` (the list is a state model). A state list is closed: it cannot allow other values (422 `state_closed`, also a CHECK).
- The names of the states are the existing `label_en` and `label_ar` of the values, the colour is the existing `colour`. All stay editable in Settings > Lists. Nothing is renamed or removed.
- Read: `kind` is in the list reads (`GET /list-catalogues`, `GET /list-catalogues/{code}`) and in the audit. Write: `kind` in the create and patch body (`POST`, `PATCH /list-catalogues/{code}`, If-Match as before).
- Web: Settings > Lists, the list dialog has a "Kind of list" choice (EN/AR) with a hint, and the list header shows "State model" for a state list.

## Reuse
`admin_save_list_catalogue` and `list_catalogue_json` are patched in place from their live text (idempotent), the audit, the reason and the admin check are unchanged.

## Rollout (decRC-1)
Lists screen only (the one place a catalogue is created or edited). Existing lists keep `list`. Which lists become state models is an admin choice per list; nothing is converted automatically. Other places that show states (register state column) are listed in `fr-rollout-scan.md` and keep their fixed five states.

## Rollback
Switch the list back to `list`, or drop the column; nothing reads it for behaviour.
