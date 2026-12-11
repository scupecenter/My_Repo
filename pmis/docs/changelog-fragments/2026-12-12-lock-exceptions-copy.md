# Lock exceptions and the documented copy behaviour (C4-4, contract 0.15.10460)

- Per-person/per-role exceptions to a record lock: an exception lets one person or one role edit the listed fields of a locked record
  (an empty field list means every field). It never covers a delete or an unlock, it applies only when enabled for the kind
  (off by default), and every write under an exception is audited.
- A copy of a locked record is unlocked: no lock row, column lock or exception is ever copied, and the copy dialog says so.
  The original keeps its lock.
