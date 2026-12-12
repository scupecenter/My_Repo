# Cell history popover (R3-37) and pinned view chips (R3-39)

## Covered
- R3-37: a small history button in field cells of register tables opens a popover showing who changed the value, when, and from what value to what value, matching the field history already shown in the record form.
- R3-39: saved views can be pinned as one-click chips in a row above lists on every screen that has saved views; one click applies the view, a second click clears it.

## Excluded
- No data writes from either surface; no permission changes; no deployment.

## Connections checked
- Both switches live under Settings > Screens > Interface as per-device settings, off by default, in EN and AR. The popover reuses the existing field-change audit feed and is shown only to users who may already read the audit log.

## Docs
- Changelog fragments `2026-11-30-cell-history-popover.md` and `2026-11-30-pinned-view-chips.md`; ops notes `docs/ops/cell-history-popover.md` and `docs/ops/pinned-view-chips.md`.

## Registers adjusted
- None.

## Rollout
- No migration. Both features ship off by default and enable per device. Not run locally; CI is the first run.
