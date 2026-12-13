# 2026-12-13 — Task due reminder setting registered in the central registry (9661)
**Fixed**
- Migration 9661 declares `tasks.due_reminder` (seeded by 9629) in the central settings registry
  with its seed default, OFF by default, editable in Settings > Data > Registry. The registry
  completeness check on current main flagged the undeclared key. Mirror byte-identical.
