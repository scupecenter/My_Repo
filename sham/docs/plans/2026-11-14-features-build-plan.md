# Feature build plan after the advanced research (2026-11-14)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

References: the advanced research report (in the conversation, 2026-11-14), `2026-11-14-features-review.md`, and `2026-11-14-dashboard-review.md`.
Rule: nothing existing or agreed is deleted; additions and development only. Everything below is read-only or opens the existing action, and changes no status, owner or date, and does not enter the Master export.

## Build order (one merge request per item, first things first)
| # | Item | Size | Depends on |
|---|---|---|---|
| F1 | Approved status-transition table (backfilled from the audit log) + time spent in status | S | - |
| F2 | "Whose court is it in" with duration + SLA breach display in business days (green, amber, red) + stale-update marker | S | F1 |
| F3 | AND/OR filter builder (two levels) inside saved views, with a field allowlist and server-side translation, and sharing with a user, role or region | M | F1 |
| F4 | Global search Ctrl+K with Arabic normalisation (pg_trgm, unaccent and an indexed search column) and pasting several Site IDs | M | - |
| F5 | Site kanban by milestone (read-only, swimlanes by region or contractor, ageing in business days, advisory WIP) + task kanban by approval status (dropping only opens the existing action) | M | F3 |
| F6 | Dashboard in three sections: PMO and management, CW follow-up, TE follow-up, with a unified indicator layer and a default tab by role, running in parallel with the current dashboard | M | - |
| F7 | Burnup and Burndown per milestone and CFD from the weekly snapshots (scope changes only through Change Control) | M | named baseline |
| F8 | Named baselines (an immutable snapshot with step-up) + read-only Gantt (baseline, FS arrows, variance in business days, driving task, RTL) | L | - |
| F9 | Weighted S-curve + read-only forecast (optimistic and pessimistic range from the last 8 snapshots) + BEI | M | F7, F8 |
| F10 | View and digest subscriptions (internal mail only) + "view changed" indicator | M | F3 |
| F11 | Read-only Rollup/Lookup fields from the registers to the site + schedule quality checks (only the fitting DCMA warnings) | M | - |
| F12 | Bulk actions (each record audited individually and passing through L1/L2) + two-level sorting + inspection and re-inspection templates + site QR code | M | - |
| Later | Workload by contractor, 5x5 risk matrix, regions as a portfolio, disbursement-readiness warning, weekly inspection questions, ranked decision list, missing dashboard filters (phase, batch, type, owner) | - | - |

## Explicitly rejected
Automatic rescheduling, negative lag, dragging Gantt bars or creating dependencies from it, automating status, owner or date changes, AI agents, multi-step approval outside L1/L2, external-party portals, writable mirror fields, resource levelling, subjective percentages as an official source.

## Owner decisions (2026-11-15)
- The owner approved items F1 to F12 in full, the reference-dashboard gaps, and the dashboard improvements, and delegated the open decisions to the most suitable option.
- Approved defaults (all settings the admin changes without code):
  - RSL threshold: 3 dB (the most cautious), shown as a setting.
  - Velocity and forecast calculation window: the last 8 weeks (matches the research recommendation and dampens holiday-week volatility).
  - 5x5 risk matrix: low 1 to 4, medium 5 to 9, high 10 to 16, critical 20 to 25.
  - DCMA thresholds: 5% for positive lag, BEI below 0.95, and FS not less than 90%; warnings only, not official indicators.
  - SLA on the dashboard: the count with the median and the 85th percentile.
- Approved dashboard additions (F13, immediately after F6):
  1. Data quality dashboard.
  2. Swap and relocation table by scenario.
  3. 5x5 risk matrix and top open risks.
  4. Ranked decision card with the "act now" and "watch" tags at the reference-dashboard weights.
  5. Median and 85th percentile for SLA.
  6. Printable dashboard sheet, A4 landscape.
  7. The missing filters: phase, batch, type, owner.
  8. Site timeline with baseline and variance (built with F8).
