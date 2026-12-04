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

## Not in this change
- TableKit, TableStandard and StandardTable are untouched. Their grids keep their own identity pin and the Display "Freeze the first columns" switch. Extending the pick to them needs an owner OK to touch those files.
- The Site Hub grid view (Sites.tsx, TableKit) keeps its default pin.

## Tests
`components/frozenColsSitehub.test.tsx` (clean-up of the stored list, sticky offsets, no default change), `pages/frozenColsSettings.test.tsx` (pick, order, limit, reset), plus the existing wide-table suites.
