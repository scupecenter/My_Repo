# Fix: GET /dashboard/ops permit status count (N-001)

Status: built. Product: Telecom Site Delivery Workspace. Bug fix, no migration, no contract change, no permission change.

The permit status count in `dashboard-ops.service.ts` grouped by an expression (blank status shown as "(none)") and ordered by the raw column with a collation. PostgreSQL then asks for the raw column in the GROUP BY and the endpoint answered 500 for a caller who sees the permits section. The grouped expression is now selected in a subselect and the outer query orders by its output column (count first, then status in the C collation, as before). The response shape and order are unchanged.

Test: `test/dashboard-ops-permit-status.test.ts` runs the same statement shape, including blank and null statuses.
