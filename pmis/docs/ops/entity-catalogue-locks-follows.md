# Locks row and follows from the catalogue (FR-6 step 4 and step 1 follows, migration 4002, contract 0.15.4002)

- **Locks row.** Settings > Registers > Entity features lists one `locks` row for each kind that can be locked (site, company, task, snag, document). Names, order and the active flag can be edited like any other row.
- **A locks row is a catalogue entry only.** It does not switch anything. Whether a lock refuses a write is decided only by the setting `locks.records` (Settings > Registers > Record locks) and its excluded kinds. Hiding a locks row changes nothing about who can lock or who can write.
- **Follows.** `x_follow()` now needs an active `follows` row for the kind (site, register record today). Hiding the row stops new follows on that kind with a 422 `validation_failed`. Removing a follow is never blocked.
- **Unchanged.** The read rule for following is the same: only a record the caller can read can be followed, and anything else answers 404. A kind added to the catalogue still needs its own read rule written before it can be followed; that is a permission rule and is not a catalogue row.
- **No new right, role, table or grant.** The migration widens one CHECK list and inserts five rows.
- Rollback: set the follows rows active again. The locks rows can stay.
