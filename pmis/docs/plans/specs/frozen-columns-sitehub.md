# Spec: frozen columns in Site Hub (AGR-FROZEN-COLS-SITEHUB)

Decision (owner, 2026-11-29): Site Hub freezes the row number and Site ID, plus any extra columns the user picks. The choice is configurable in Settings and kept across scopes.

## Behaviour
- `#` and Site ID stay frozen as before (WideTable). Up to 3 extra Master columns can be frozen after them, in the order picked.
- A frozen column has no group header (a group that scrolls away cannot hold it). Its sticky offset is `80 + 110 + the widths of the frozen columns before it`, each at its own width (150, or 220 for the site name column).
- The choice is the same in every scope (Master, CW, TE and so on). A picked column the scope does not show is skipped and returns with a scope that has it.
- Personal: kept in the person's own draft store, key `form.viewpref.frozen-cols-sitehub`, payload `{ ords: number[] }`. It follows the person to any device. No migration, no new endpoint, no admin right.
- Settings > Screens > Tables, second card "Frozen columns in Site Hub": pick from the Master columns (# and Site ID are not offered), reorder, unfreeze, reset. The picker disables more boxes at 3.

## Reuse
WideTable (new optional `frozenKeys` prop, default none, so no other screen changes), the drafts store (as the open-record choice), `useSiteMasterSections`, `bareHeader`.

## Every other table (owner OK 2026-12-04: features everywhere they fit)
- TableKit grids (Site Hub grid view, registers, My Work, task grid, library archive, StandardTable and log tables): the Columns menu has a pin switch on each non-identity column. A person freezes up to 3 (`FROZEN_MAX`); they move after the identity columns and stick after them (`Prefs.frozen`, per screen, kept with the other column prefs; "Reset columns" clears it).
- The identity columns, "Freeze the first columns" off (Display), and saved views are unchanged: with the identity columns off no extra column is frozen, and applying a saved view keeps the person's frozen picks.
- Additive only: `ColumnMenu` has an optional `freeze` prop (default on; Daily Plan passes false because its own table draws no sticky columns), `pin()` is now given `tbl.cols` in StandardTable and LogTable so several frozen columns stack. No security or permission code changed.
- Site Hub wide table: the Settings picker above (the wide table is not a TableKit grid).

## Tests
`components/frozenColsSitehub.test.tsx` (clean-up of the stored list, sticky offsets, no default change), `pages/frozenColsSettings.test.tsx` (pick, order, limit, reset), `components/frozenExtraKit.test.tsx` (TableKit pin switch, offsets, limit, identity off), plus the existing wide-table suites.
