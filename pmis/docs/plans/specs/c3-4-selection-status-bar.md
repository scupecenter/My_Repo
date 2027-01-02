# C3-4 — Selection status bar, export totals, PMO register totals

Contract 0.15.10425. No migration: the switches are device settings (`totals_row`,
`sham.statusbar.fns`, `sham.export.totals`) and the export flag rides the existing export job scope.

## One set of functions, two named scopes

Sum, average, count, min and max come from `columnTotals.ts` everywhere: the grid totals row,
this status bar, the exported totals block and the server totals. Two scopes exist and are
always named, never mixed:

- **Local** — computed in the browser over the selected rows of the loaded page only. The bar
  says so in its first line. It never crosses pages and never feeds a dashboard or a pack.
- **Server** — computed by the server over the whole filtered set
  (`GET /registers/:key/records/totals`, the G3-2 contract). The bar shows it beside the local
  figure, named as the reference. Until the server answers, the bar still names it as the
  reference and shows no invented figure.

## Status bar

`SelectionStatusBar` at the foot of the register screen (list, wide and grid layouts share the
same selection). Gated by the `totals_row` device switch, the same switch as the totals row.
Per column: the functions the person chose on this device (all five by default, at least one
stays on). A text or date column shows count only — an average of text is never shown. Only
columns the catalogue lets the reader see are totalled. Small screens: count and sum only.
`role="status"` announces the selection.

## PMO registers

Risks, benefits and contracts get a headline: total risk exposure (probability x impact when no
stored exposure field exists — the score is derived on read, so the bar totals the same stored
assessment numbers the server totals), total benefits value, total contracts value, with count
and average. The bar states that its figure is local on the selection and the server total over
the filtered set is the PMO decision reference, and shows that server figure when it answers.
The portfolio dashboard and the scheduled PMO packs read the server figure from the same totals
source — one number, not two; the local bar figure is never their input.

## Export totals

- Selected-rows CSV: the totals block (scope line, then one row per function) under the rows,
  labelled "over the selected rows", figures under their own columns.
- View export (Excel): `ExportView.include_totals` appends the same block under the exported
  filtered rows, labelled with that scope in the file itself. Only the rows and permitted
  columns the sheet writes are totalled, so a column without a view right contributes nothing.
  A full or partial Master export never carries the block: that file is read back as data.
- The device choice (on by default where totals are on) is in the status bar settings row and
  applies to both exports.

## Overlap

C3-6 (#3959) has a grid-view status line with cells/numbers/sum only; G3-3 (#4014) explicitly
deferred the live status bar and totals export; G3-2 (#4012) owns the server totals endpoint,
which this item consumes and does not rebuild.


## Package I — one totals carrier (2026-12-12)

The server totals endpoint of G3-2 (`GET /registers/:key/records/totals`,
shared `recordConds` filter, permission-filtered by module view + region,
latest version only, five functions, 422 on unknown/non-numeric/derived/
duplicate/>20 columns) is carried into this PR, with its API test and mock.
This PR is the ONE totals carrier (server figure + selection bar + export
block + PMO headline, one five-function semantics); the duplicate totals
PR #4012 is closed as carried into here. The totals-row surface of #4012 is
superseded by the status bar's server figure; `grid_menus` settings stay
with G3-1 (#3938).
