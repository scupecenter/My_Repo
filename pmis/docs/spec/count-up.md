# Animated numbers (ENG-18)

Status: coded locally. Approved by Ahmed 2026-12-01 17:45:21, relayed by Main, default on.

## Behaviour
- A figure counts from 0 to its value the first time it shows in a page load (once per figure key), about 0.7 s.
- When the user causes a change (a delete, add, approval, filter or save: any mutation, from its start to 3 s after it settles) the figure steps from the old to the new value, up or down, 0.2 to 0.35 s. A change from background refresh jumps with no movement.
- Money amounts count on open only.
- Reduced motion, or the Settings switch off: no movement. Screen readers get only the final value. The last frame is always the real value.
- Sidebar badges do not count on open; only a user-caused change moves them.

## Setting
Settings > Screens > Motion, one switch (`motion-countup`), default on, EN and AR with a hover hint. Stored per browser like the swipe and celebrate switches beside it, so there is no migration, no grant and no new table. An organisation default can be added later through `ui.features`.

## Code
`lib/countUp.ts` (preference, user-action window), `components/AnimatedNumber.tsx` (`AnimatedNumber`, `AnimatedText`, `AnimatedMsg`, `Fig`), `main.tsx` (MutationCache hooks).

## Where it applies
Dashboard: KPI tiles, hub cards, data-quality figures, Scorecard, Ops, Permits, Phase, L4, Quality, Readiness, Stock, Approvals, Changes, S-curve, Finance, Activity, Charts, custom widgets. Lists: TableCount (total, filtered, selected), Site summary strip, Library and Archive counts, Media counts, site snags, Daily Plan, Inbox, Messages, Assignments, sidebar badges, Audit log shown count, Profiles counts.

## Does not apply
Table-row cells in Compare and PsTable, ids and dates, chart axes, dialog titles, character counters, anything inside print and export.
