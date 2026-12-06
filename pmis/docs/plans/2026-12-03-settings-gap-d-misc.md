# SETTINGS-GAP D: System values, group `misc` (2026-12-03)

Stacked on gap C (#2429), B (#2425) and A (#2421). Adds two keys: `dashboard.health_approved_factors` (codes D, I, P, B, S, F; default D, I) and `warehouse.central_name` (text 1 to 80, default "Central Warehouse").

Checked and not rebuilt: `access_request.texts` (own screen and API in Settings > Access), `qc.exif_tolerance_hours`, `documents.new_version_inherit` (Settings > Documents QC).

Migration 2789 adds the kind `text` to the writer (trimmed, no control characters) and replaces the catalogue (eleven earlier rows plus two). Readers unchanged. No table, RLS, role, permission key or grant change.

Tests: web (defaults, bad factor code refused, empty name blocks save, save), limits helper; API pure test (mirror identical, catalogue, text kind present). The API suite runs in CI.

Rollback: re-run the 2788 catalogue and 2787 writer bodies. Saved values stay in `settings`.
