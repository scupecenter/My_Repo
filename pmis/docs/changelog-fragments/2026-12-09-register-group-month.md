## تجميع التواريخ حسب الشهر في جداول السجلات

### Added
- `GET /registers/{key}/records/groups` takes the optional `bucket=month`: a date field of `by` or `then` is grouped by calendar month (`YYYY-MM`) instead of by day. Other columns and the counts and subtotals are unchanged; any other bucket value is a 422.
- A "Dates by month" switch next to Group by in the Layout panel when a date column is grouped. It is kept in the address (`gb`) and with the saved view, and the fold state is kept apart for the monthly grouping.

### Open
- Subtotals in the export are not part of this change: the register export is built from the export templates, and a grouped export needs its own decision.
