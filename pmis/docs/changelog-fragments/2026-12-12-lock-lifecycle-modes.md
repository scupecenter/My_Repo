# Lock lifecycle and modes (C4-2, contract 0.15.10441)

- Auto-lock on state: a rule per (kind, state) locks the record automatically when it enters
  the state, with the fixed automatic reason and the System Admins notified. A transition never
  fails because of a lock rule: a refused door returns a skipped outcome.
- Warning mode per kind (block by default): a warn-mode lock shows a warning and asks for an
  explicit confirmation instead of refusing; every override is audited. A delete is always a
  hard block, never a warning.
- Scheduled locks (start/end): a schedule row becomes a lock row when its start arrives and
  expires when its end arrives (hourly tick). A lock with no end needs explicit confirmation,
  unless the default expiry fills the end in.
- Gate locks expire at the next gate of the same project when gate expiry is enabled.
