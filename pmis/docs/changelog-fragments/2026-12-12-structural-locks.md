# Structural locks (C4-6, contract 0.15.10462)

- List/view-level lock: freeze the structure of a saved view, a register view or a list (columns, order, filters) while its
  records stay editable. A structure change on a locked view is refused with 403 `register_locked`; a record write is never
  refused by a view lock. View locks show in `locks_open` as kind `view_structure`.
- Program/portfolio-level lock: `program` and `portfolio` join the target kinds of the extended lock store. Freezing a program
  flows down to the projects, gates and baselines under it (cascade, on by default) and blocks creating projects under a frozen
  program; with the cascade off, only the program structure is frozen. The freeze is a high-risk action with a countdown
  confirmation in the interface. Program and portfolio locks show in `locks_open` through the extended store.
- Settings: view locks off, program locks off, program cascade on by default (System Admin only, reason + audit + If-Match).
