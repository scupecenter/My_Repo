## Overdue alerts for a due date (m048)

### Added
- The date alert (date_approaching) now accepts an optional `overdue_days` parameter: it also notifies about records whose date passed up to this many days ago, once per record and date. The default value is 0 with no change to saved rules. It suits overdue outputs-register deliverables (due_date).
