# m048: overdue notifications for the Deliverables register (F4 follow-up 2)

## Spec (from docs/plans/2026-11-27-spec-f4-followups.md, section 2)
Reuse the date-alert (L5) mechanism, do not build a second one. The Deliverables register already carries `due_date`; L5 (`date_approaching`, migration 0700) is on main but fires only from today up to N days ahead ("dates already past do not fire").

## Change
- Migration 2000 (mirror `db/sql/1999_alert_date_overdue.sql`): `date_approaching` takes one more optional param `overdue_days` 0..365 (default 0 = unchanged). With it the daily run also fires for current approved records whose date passed up to that many days ago. In-place, idempotent patches of `alert_rule_params_errs()` and `alert_rules_run()`, with an explicit error when an anchor is missing.
- Same journal (once per record and date), same audience, templates and in-app delivery. `{{days}}` is negative for overdue records.
- Settings > Alerts > Rules: the date alert form gets "Also overdue by (days)" (EN/AR).
- Register choice stays the existing closed list; to alert on overdue deliverables an administrator adds a rule on the `deliverables` register with its `due_date` field and a number of overdue days. No rule is seeded and nothing is switched on.

## Not changed
No new kind, table, endpoint, grant, role, permission key or security setting. Saved rules behave as before.

## Checks
Not run locally (no PostgreSQL/node_modules in the build sandbox). API tests in `test/alert-rules.test.ts` (validation 0..365; fires once for a past date inside the window; not for older dates; a rule without it still skips past dates) run on CI with the DB jobs.
