# ADR 0017: Companies page

- Status: Accepted, 2026-11-28 (recorded decision). The build is in progress.
- Status: Accepted, 2026-11-28 (owner decision). The build is in progress.
- Update 2026-12-04 (checked against main): the Companies page is built: `/companies` and `/companies/:id` (`CompanyPage`) exist in the web app. "The build is in progress" above is out of date.
- Related: the contractors register, ADR 0016 (Report Center), `docs/reference/relations-map.md`.

## Context
Contractors, suppliers and other parties appear in several registers, and their reports sit in a separate screen. Users want one view of a company: who it is, how it performs, what it holds.

## Decision
1. **One Companies page** replaces the separate Contractors and Contractor reports menu entries. The two become tabs of one page. The old catalogue key stays in the database (hidden, never deleted), so saved layouts keep working.
2. **A company page** (`/companies/:id`) shows an Overview, a Performance tab and the Record, then Teams, Contracts, Orders, Scope and History tabs.
3. **Status already protects orders.** A company with status Suspended or Blacklisted is deactivated and cannot receive new orders (database functions `060` and `065`). The new work adds the reason, date and approver as additive register fields, a warning when a request or order picks such a company, a duplicate check, an order value field and a status history line.
4. **A performance score** comes from an engine with settings: weights per factor, manual factors, a monthly frozen history and custom factors. The factors follow common supplier-management practice and are listed in the plan.
5. **Rights** come from the responsibility matrix as before. Nothing in this page widens a permission.

## Consequences
- Reports about a company are reached from its page, not from a separate screen.
- Anything that names a company links to its page.
- The score is an aid for people; it never blocks work by itself.
