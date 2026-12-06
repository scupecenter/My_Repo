# U-09 step 5: the one lock list screen

Settings > Security gets "Open locks" (admin only): every open lock of every store in one list, read from the view `locks_open` (4814, 4837) through `GET /locks/open` (contract 0.15.4840).

- Columns: kind, target, scope, reason, locked by, locked at; a kind filter; newest first; at most 500 rows, with a note when more exist.
- Read only. No lock or unlock button: each kind keeps the door that owns it (`reg_record_lock_set`, `ent_lock_set`, `site_workflow_locks_set`), with its right, reason, step-up and audit.
- The view is security invoker, so each lock store keeps its own row-level security; the endpoint also needs the System Admin settings view, like the other Settings lists.
- No migration, no new permission key, role or widening. English and Arabic labels, RTL safe.

Remaining after this step (not built, stated in the U-09 plan): the site sequencing check as a lock row, a column-lock door by kind, dropping the old tables (a later reviewed change).
Tests: `pages/settings/OpenLocks.test.tsx`, `apps/api/test/locks-open.test.ts` (CI), settings search and route parity tests.
