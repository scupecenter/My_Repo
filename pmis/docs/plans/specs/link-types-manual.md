# Link types with meaning (FR-3, F2 types)

Migration 1676 (mirror `db/sql/1676_link_types_manual.sql`), stacked on FR-2 (#1767, migration 1672). Additive: seeded types and one write door; no permission or RLS change.

Decision 3 of 15 (2026-11-29): links get a meaning - blocks / is blocked by / duplicates / relates, like Jira and ClickUp; the types list is edited in Settings (names, Arabic names, active flag, order; the Settings screen came with 0922).

Built here:
- The four types, seeded: blocks and is_blocked_by between tasks, duplicates and relates between register records.
- The write door `record_link_add` / `record_link_remove`: manual types only, the kinds must match the type, both ends in the caller's region read scope; the API checks the module edit right of each end. Reason and audit, like every settings write. The store keeps source_ref = `manual`; a declared link still follows its field.
- `POST /record-links` and `DELETE /record-links/{id}`.
- Chips on the task drawer and the register record page; a blocked record shows the red Blocked-by chip.

Not built here (next slices): feeding the stuck-site alerts, the critical path and the relations map; an Impact view; more kind pairs (snag to document relates, and so on); a full link manager screen.

Rollout: applies to tasks (blocks, is_blocked_by) and register records (duplicates, relates). Does not apply to other kind pairs yet, and it does not change the declared Register links (they keep their own flow).
