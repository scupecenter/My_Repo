# Presence and suggestions on a locked record (C4-5, contract 0.15.10461)

- Presence indicator: the five record kinds (site, company, snag, document) join `record` and `task` in the edit presence;
  a heartbeat can name the field being edited, the caller can hide their own presence, and the list carries the lock state
  of the record — the early warning for an editor whose record is being locked while they edit. Presence is display only:
  it never blocks anyone and never replaces the governance lock. The new kinds need presence enabled (off by default).
- Suggestions mode: propose a change to a field of a locked record with a reason; the holder of the lock right accepts or
  rejects it with a reason. A suggestion never changes the record directly — only an accepted one writes, as a system write
  through the guard. If the lock is lifted, the pending suggestions are void. New suggestions and decisions notify the lock
  owner and the suggester (kind `followed_change`; no new notification kind).
