# Locks on records (FR-6 step 3, migration 1116, contract 0.15.1116)

- Draft. Settings > Registers > Record locks has a switch, off by default. While it is off nothing is refused, even if a record has a lock.
- A System Admin locks or unlocks a site, company, task, snag or document with a reason (the lock button next to the record's title; step-up needed). Each change is in the audit log.
- While a record is locked and the switch is on, nobody but a System Admin can change or delete it: the screen shows "This register entry is locked". System jobs still run.
- Kinds left out in Settings are not refused. Register records and warehouse items use their own locks.
- Activity tab: lock and unlock events appear with `include=locks`.
- Rollback: switch it off (nothing is refused again). Locks are kept and apply again when it is switched on.
- Lock button: the same button is on the company page, on each snag (site snags list) and on each document row, as well as the site page and task drawer. Only a System Admin sees it, and only while the switch is on or the record is locked; other users make no request.

- Entity features lists a `locks` row per lockable kind (migration 4002). It is a catalogue entry only; the switch above stays the only control. See `entity-catalogue-locks-follows.md`.

## Column locks
- Settings > Registers > Record locks > Locked columns: a System Admin locks a column of a kind (reason and step-up needed). It applies to every record of that kind, only while the switch above is on.
- A locked column cannot be changed by anyone but a System Admin; the screen shows "This register entry is locked" with the column name in the detail. Other columns of the record stay open. System jobs still run.
- Unlock the column in the same list. Rollback: switch the record locks off, or unlock the column.
