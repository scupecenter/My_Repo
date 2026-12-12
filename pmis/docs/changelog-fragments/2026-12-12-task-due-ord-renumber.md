# 2026-12-12 — Task due reminder: catalogue ords renumbered 71/72 to 73/74
**Fixed**
- `task_due` / `task_overdue` now join `notif_catalogue()` at ord 73 and 74. Ord 71 and 72 are
  `due_date_overdue` / `due_date_escalation` from the merged due-date work, so the reminder kinds
  no longer collide with them. Migration 9620, its mirror, the spec and the test move together;
  no behaviour change.
