# Contractor watchlist (GAP2-07)

Design note. Contractors Reports gets a short list of the companies that need attention, so a manager does not have to read two tables side by side.

- Source: the document compliance of each company (`GET /companies/compliance`: expired, expiring, missing) and the company score (`GET /company-score/ranking`: total and `flow.late_tasks`). No new endpoint, no table, nothing stored or sent.
- Flags: expired documents (always), expiring and missing documents (switchable), a score below a limit, late tasks at or above a limit.
- Order: worst first (expired, low score, late tasks, missing, expiring), then by name. A row links to the company page. CSV export of the list.
- Settings: Settings > Screens > Interface, section `contractor_watch` {enabled, include_expiring, include_missing, min_score (0 to 100, 0 = off), min_late_tasks (0 to 1000, 0 = off), show_ok}. Migration 8905 only patches the `ui.features` default and validator. Data reset: no new table, no row.
- Mobile: the table scrolls sideways on phones (same pattern as the other report tables).
- i18n: EN and AR (`contractorWatch.*`, `ui.cw_*`).
- Code: `apps/web/src/lib/contractorWatch.ts`, `apps/web/src/components/ContractorWatch.tsx`. Tests: `lib/contractorWatch.test.ts`, `apps/api/test/ui-features.test.ts`.
