# Progress curve source (contract 0.15.1190)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

The dashboard progress curve (planned against actual, weekly velocity, forecast date) used to read only the frozen weekly Project Status snapshots. Those carry central items typed by hand (manual values and manual plan points).

- Setting `dashboard.curve_source`: `snapshots` (default, the former behaviour), `tasks` (computed from task data) or `tasks_reports` (task data plus the Site Daily Reports once that register is present). Changed in Settings > Dashboard with a reason; audited as `curve_source_update`.
- `GET /dashboard/progress-curve`: weekly points computed on read. The Project Status engine runs once per week with that week's reference date, with the transaction setting `pmis.dash_no_manual` on. In that mode `dash_build_wi` gives a central item that is not measured from tasks the weight 0, so the typed values are left out and the other weights are renormalised. Nothing is stored or rewritten.
- Typed values (manual values and manual plan points) stay in Project Status as an override. They are not part of the curve unless the source is `snapshots`.
- The card reads the setting. With `tasks` or `tasks_reports` it draws the computed points; with no points yet it falls back to the snapshots. Velocity and forecast run on whichever series is drawn.
- `reports_applied` is false in this change. Adding the Site Daily Reports to the actual series is a separate change stacked on the daily reports register.
- Database: migration 1190, mirror `db/sql/1190_curve_source.sql` (byte-identical): `curve_source_json()`, `admin_save_curve_source()`, and an idempotent in-place patch of `dash_build_wi`.
