## 2026-12-03 (Assignments): Checking module keys

**Added**
- An assignment carrying a module key that matches no module (a typo or a renamed module) is no longer accepted. The rejection appears with the code unknown_module in bulk assignment, bulk update and copying, including modules taken from the role.
- A read-only report showing the module keys in current assignments that match no module, with the count of assignments and people. Nothing changes automatically.
- No migration, table, permission key or role.
- The assignments page shows a notice above the list with the module keys that match no module, with the count of assignments and people, and it disappears when there is nothing.
