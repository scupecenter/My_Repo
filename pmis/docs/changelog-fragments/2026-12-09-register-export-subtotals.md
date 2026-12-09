## مجاميع فرعية في تصدير جدول السجل المجمّع

### Added
- The view export of a register grid can carry the grid's grouping: `ExportView` takes optional `group` (one or two columns), `subtotals` and `bucket` (`month`). With `subtotals` the same sheet has a header row with the count of each group, the rows, a subtotal row (count and the sums of the number columns) after each group and a grand total at the end. The rows come sorted by the group columns first. Off when omitted, and a sheet exported without it is unchanged.
- A "Subtotals in the export" switch in the Layout panel next to the grouping (per device, off by default). The export setting is per request, not a project-wide setting.

### Open
- A project-wide default for the switch is not part of this change.
