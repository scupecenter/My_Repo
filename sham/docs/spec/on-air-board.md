# On-Air board of the regions (N-115, contract 0.15.896, no migration)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

A card on the dashboard that shows which region took the most sites On-Air this month and how many months in a row each region has taken at least one.

- A site is On-Air when its MS6 task is approved (as the monthly On-Air counter reads it). The month is that of the approved date.
- `GET /dashboard/on-air-board`: needs `dashboard.view`; the regions are those of the caller's sites view scope. Per region: sites, On-Air total and percentage, this month, last month, the streak in months and the best streak. Ranked by this month, then the total, then the streak; equal regions share a rank.
- Streak: months in a row up to this month with at least one site On-Air. A running month with none does not break it until the month ends.
- Read only. Nothing is written, no table, no timer, no notification.
- Switch: Settings > Screens > Motion, "Show the On-Air board of the regions on the dashboard" (per browser, on by default, like the On-Air celebration). Strings `onairboard.*` and `motion.onair_board_*` (EN/AR).
- Tests: `apps/api/test/on-air-board.rules.test.ts`, `onAirBoard.test.tsx`, `e2e/onair-board.spec.ts`.
