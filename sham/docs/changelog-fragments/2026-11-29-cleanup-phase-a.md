## 2026-11-29 (Cleanup-A): Removing unused screenshot scripts and moving the P9 note
- **Changed:** three screenshot scripts `apps/web/shot-dash-*.cjs` that no file in the repository references were deleted.
- **Changed:** `docs/plans/ui-review/P9-warehouse.md` was moved to `docs/plans/P9-warehouse.md` without changing its content; the status and done sections stayed as they are.
- **Changed:** `/.mcp.json` and `/.claude/` were added to the root `.gitignore` (local assistant tools, not part of the system).
