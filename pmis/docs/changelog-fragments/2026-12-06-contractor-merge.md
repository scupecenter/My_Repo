## 2026-12-06: Merging duplicate contractors
**Added**
- Merge a duplicate contractor into the surviving contractor from Settings > Import: a preview with all the tables and counts that will move, then the merge with a reason (migration 8460).
- Every column pointing at the contractor is discovered from the database, so its records move in one operation, and its aliases follow it. The duplicate is hidden and points at the survivor and is not deleted. A unique-key conflict refuses the whole merge with no partial move.
- A merge log, and the matcher no longer shows the hidden contractor.
**Security**
- The same door as site merging (system admin only). No new permission key. Merging people (accounts) is deliberately not built.
