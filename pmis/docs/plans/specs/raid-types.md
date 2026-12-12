# RAID completion: assumptions and external dependencies (gap 5)

Migration 0910 (mirror `db/sql/910_raid_assumptions_dependencies.sql`), contract 0.15.910. No new register, no new table, no grant.

## What it adds
- Risks register, record type `assumption`: Risk ID and Risk Statement (the register's own fields) plus basis, owner, validate-by date, status (list AssumptionStatus: Open, Validated, Found wrong, Closed), what happens if it is wrong, and a link to an issue.
- Issues register, record type `dependency`: Pending Issue and Issue Status (own fields) plus kind (list DependencyKind: Customs, Utility, Landlord consent, Permit authority, Other), party or authority, reference, requested, needed by, expected and received dates, and the issue it blocks. It may have no site (`site_optional_types`). The held-up task is the existing Blocked Gate / Task field.
- The type is optional. Every existing risk and issue has no type and is unchanged. An issue may also be saved without a site (register_definitions.site_optional, default false elsewhere): a problem that is not tied to one site is a global row, held by the register's global Matrix cells, exactly like a risk. The form of an untyped record shows none of the new sections; an assumption hides scoring and response; a dependency adds its section.
- Links go through `register_links` (not enforced): assumption -> issue, dependency -> issue. The picker, `record_related()` and the Related records panel read them.
- Settings: both lists are Settings > Dropdown lists (add, rename, reorder, hide). The expiry radar setting `expiry.radar` gets a risks entry (validate-by, 14 and 7 days) and an issues entry (needed-by, 14 and 7 days) when none exists. The radar function gets an optional `done` condition (`{"field", "values"}`) so a validated assumption or a closed issue does not warn; entries without it behave as before.

## Not changed
Risk score, risk matrix and the dashboard risk card read the legacy risk data and the `status` of ordinary risks; assumptions carry no probability or impact and their own status, so they stay out. Server rules for required fields stay at the register's own (Risk ID, Statement, Issue, Raised date, Issue Status).

## Tests
`apps/api/test/raid-types.test.ts`, `registerForms.test.ts`.
