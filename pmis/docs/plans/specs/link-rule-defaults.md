# Link rule engines ship a proposed set, switched off (gap 10 of the links review)

Ahmed's approval for all gaps is relayed by the main agent (01:03 and 01:07 on 2026-12-03): complete, safest, nothing lost, full Settings.

Both engines were seeded empty: `register_link_fills` (0772) and `link_triggers` (0629). Migration 4380 adds a proposed set to each, all OFF (`is_active = false`, `enabled = false`):
- hlc.procurement_record_id: hlc_approval_date to procurement.hlc_approval_date.
- gecol.procurement_record_id: installation_finish to procurement.actual_end.

Rows are inserted only when the link is declared and active and both fields exist, are not derived and have the same type. Re-running adds nothing; an admin's edit is never overwritten. Nothing fires until a System Admin switches a row on in Settings (reason, audit, as today). Fills only touch an empty field of a target still in entry; triggers only propose a new version.

No new table, RLS policy, grant, EXECUTE or permission key: data rows in the two existing tables and one audit row. Migration 4380 mirrored in `db/sql`.
