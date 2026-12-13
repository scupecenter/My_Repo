# Report Center advanced (11710)

Verified existing first, not rebuilt: certification, lineage and quality status (10321, #3928); reports settings, source index and library (9906, #3988); scheduling, retries and alerts (0896/0900, #3989); saved-view calculated fields (10262, #3993); schedule subscriptions (10303, #3944); per-user layouts (10101, #3990); layout designer settings panel (10280, #3940); layout templates and print preview (10322, #3930); board pack (11619, in this carrier); PMO pack versions (10300, #3939); drill-down (10101/10263); metrics dictionary consumed by `pmo_metrics`.

Genuinely new here:

- **Visual calculated fields** on a ready-report run: pick a numeric column, an operator (add, subtract, multiply, divide, percent, average, min, max, first present) and a column or constant. The stored form is an allow-listed tree; there is no free formula text, no SQL, no drag-and-drop and no public link (ADR 0016 section 7). Off by default (`reports.advanced.calculated_enabled`); fields are saved in design options and evaluated over rows already read under the caller's grants.
- **Layout consistency**: one saved layout (view, column order/visibility/width, paper, orientation, totals and as-of switches) in design options, applied once on the server. The run carries a layout descriptor hash; screen, print sheet, CSV export (grouped view exports groups with totals) and the schedule payload carry the same hash. Opening a saved design prints with its saved layout.
- **Report comparison**: `POST /reports/ready/{key}/compare` runs two parameter sets and answers added, removed and changed rows on a key column, with totals and group deltas.
- **Custom packs**: ordered sections over ready reports (plus narrative slots), private or shared read-only, no figures stored. Running a pack reads each section under the reader's access; a required section that cannot be read is named missing. Off by default.
- **Performance analytics**: counts-and-durations telemetry per run (never row values), retention in settings; `GET /reports/performance` (settings editors) answers runs, average/p95/max duration, failures, truncated runs, users, and slow/failing/unused flags.
- **Full settings**: `reports.advanced` with a guarded write door (System Admin, reason, If-Match, audit) and the settings switches in the advanced panel. An admin chooses and activates; no coding.
