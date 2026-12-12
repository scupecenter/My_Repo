# Structural locks — operations (C4-6, 0.15.10462)

## Scope decision (recorded — do not reopen without a design)

- A view lock freezes STRUCTURE ONLY: the columns, the order and the filters of one list or view. Its records stay editable.
  A structure change on a locked view is refused with 403 `register_locked`; a record write is never refused by a view lock.
- A program/portfolio freeze FLOWS DOWN (cascade, on by default): a frozen program blocks creating projects under it and
  freezes its projects, gates and baselines. Project, gate and baseline writers call `program_child_locked(program_id)`.
  With the cascade off, only the program structure is frozen. The freeze is a high-risk action: the interface counts down
  10 seconds before the freeze can be confirmed.

## Stores

- `view_locks`: one open lock per (kind, key); kinds `saved_view`, `register_view`, `list`; scope
  `{columns, order, filters}`, all true by default. Managing a view lock needs the list-administer right when its door
  exists (`view_administer_require`), System Admin until then.
- `entity_locks` (extended store): kinds `program` and `portfolio` join the Warehouse and Daily Plan kinds. The door is
  `program_lock_set` through the extended store, with `program_lock_require` (portfolio-board administer when its door
  exists, System Admin until then). A lock on a program that does not exist yet is ignored by the screen, as in 0565.
- `locks_open` shows every open lock, including `view_structure` rows and the program/portfolio rows.
- Settings: `structural_lock_settings` — view locks off, program locks off, program cascade on (System Admin only).
- Audit: `view_lock` / `view_unlock` / `program_lock` / `program_unlock` with before/after and a reason.
