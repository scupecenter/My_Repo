## 2026-12-07: A test protecting the dashboard calendar build after speeding it up
**Added**
- A new test (`dash-build-cal.test.ts`) verifies that the dashboard calendar table matches the calendar engine day by day (working day or not) and that the cumulative working-day counter matches, with a holiday on a working day and a holiday on a weekend day. The speed-up itself is in migration 8613 (request 3395). No migration, table, setting or permission in this request, and the performance limit (two seconds) did not change.
