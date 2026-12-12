# Hybrid delivery modes

Migration 9926, settings `agile.hybrid`, off by default.

- Every portfolio, programme, project or team scope carries an explicit delivery mode:
  `waterfall`, `agile` or `hybrid` (`agile_delivery_modes`), with cadence, sprint length, gate and
  phase codes, the gate-to-sprint mapping, planning horizon and reporting cadence.
- Hybrid names both worlds: its gates and its sprint cadence are required. Agile requires a
  cadence. Mode changes are recorded in `agile_delivery_mode_history` with the reason, and can be
  switched off in the settings (`allow_mode_change`).
- Settings carry the default mode, the allowed modes and cadences, and whether a gate review is
  required. Sprints and gates themselves are not rebuilt; this is the explicit mode layer over them.
- Writes need admin.settings edit, a reason, and are audited; while off, every function answers
  `not_found`.
