# Adaptive table columns and RTL (N-036)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

- Every table cell has a 4.5rem minimum width and wraps long words (`styles/index.css`). The row-number column is exempt.
- A table inside a scroll wrapper fills it and scrolls sideways when wider.
- Direction uses logical sides only (`ms/me/ps/pe/text-start/end`). The source test `styles/rtlLogical.test.ts` fails if a component adds `ml/mr/pl/pr/text-left/text-right`.
- No setting, no API.
