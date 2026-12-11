# 2026-12-12 — State kinds and colours (L4-4, v2 wave 0)

- State kinds reconciled to the closed eight (open, progress, waiting, done, late, rejected,
  neutral, lock): `list_values.kind` (migration 10021), backfilled from the value names
  (wait becomes waiting; progress and rejected re-inferred; lock stays lock).
- Colour overrides per kind (migration 10022, setting `state_kinds.colours`): the eight base
  kinds default to the shared tone; the ten PMO kinds (project health, gate outcome, risk
  level) carry their named colours.
- Settings > Registers > Lists shows the kind column and lets the kind be picked per value
  (suggested from the label); Settings > Registers > State colours edits the overrides.
- A kind is never colour alone: every chip carries an icon and a text label, and override
  text ink is picked for contrast in both themes.
