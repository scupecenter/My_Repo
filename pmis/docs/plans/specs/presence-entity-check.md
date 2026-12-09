# Edit presence checks the entity (links and relations gap 29)

Migration 4284, contract 0.15.4284. No table, no column, no new right.

## What it is
The soft "… is editing this record" notice (0345) took any uuid as `entity_id` for kind `record` or `task`. Nothing checked that the entity exists or that the caller can see it. The list leaks nothing on its own (it shows only the people who pinged that id), but a caller could plant or read a presence row against an entity that is not theirs to see.

## What changed
- `edit_presence_ping` and `edit_presence_list` answer 404 `not_found` when the record or task does not exist or is not visible to the caller. The predicates are the ones the data itself uses: the row security of `register_records` (`app_region_read(is_global, region_id)`) for a record, and the task read predicate of 0015 (`app_region_check(region_id)`) for a task.
- One answer covers "missing" and "not visible", so the call cannot be used to probe whether an id exists.
- `edit_presence_stop` is unchanged and unconditional: it deletes only the caller's own row, so a closed editor always cleans up, also when the entity went away. Nothing to probe there either.

## What did not change
Advisory only: nothing is locked, blocked, hidden or widened. The row security of `record_edit_presence` (each user reads their own rows), the 2-minute staleness, the heartbeat cadence, the list shape (id, display name, since). No grant, role, permission, visibility or audit change. Owner and grants of 0345 are kept (`CREATE OR REPLACE`).

## Settings
None.

## Web
No change. The consumers pass the id of the record or task already open on screen, the heartbeat and stop already ignore errors, and a failed poll renders no notice, exactly like a dropped heartbeat today.

## Inventory (apply / skip)
| Part | Decision |
|---|---|
| Refuse an entity that does not exist | applied (404, ping and list) |
| Refuse an entity the caller cannot see | applied (same 404, region predicates of the data) |
| Check `edit_presence_stop` too | skipped: it touches only the caller's own row; a check would only strand rows of deleted entities |
| A shared "entity visible" helper | skipped: two call sites, one `CASE` each, kept inline with the functions |

## Tests
API: ping and list refuse an unknown id under both kinds (404); stop on an unknown id stays 200; an entity outside the caller's regions answers exactly like a missing one (`not_found`, same problem shape) while the same-shape record inside the caller's regions answers 200; the original heartbeat, mix and stop flows now run against a real record and a real task.
