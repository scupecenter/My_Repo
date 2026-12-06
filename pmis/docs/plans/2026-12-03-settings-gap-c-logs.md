# SETTINGS-GAP C: System values, group `logs` (2026-12-03)

Stacked on gap B (#2425) and gap A (#2421). Adds the group `logs`: `logs.field_changes.ignore_actions` (LIKE patterns) and `logs.field_changes.ignore_keys` (names, leading or trailing `*`). The trigger `audit_log_field_diff` (0044) already reads both.

Left out on purpose (Main, 18:41): `logs.audit.entity_modules`, `logs.audit.full_reader_roles`, `logs.audit.team_lead_roles` (access scope of the audit log).

Safety: only the per-field detail table is affected. The audit row, hash chain and before/after stay. A pattern is 2 to 58 letters, digits, underscore or dot with one wildcard at each end at most; a bare wildcard is refused. At most 100 entries, no repeats.

Migration 2788 replaces `system_values_catalogue()` (nine earlier rows plus two). No table, RLS, role, permission key or grant change.

Tests: web (defaults, bare wildcard refused, save); API pure test (mirror identical, defaults match the patterns). The API suite runs in CI.

Rollback: re-run the catalogue of 2787. Saved values stay in `settings`.
