# Raise 10-11 px text (N-014)

Status (checked against main 2026-12-09): 3 of 4 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- `SitesTimeline.tsx` (1) and the `RegisterViews.tsx` timeline header (1) — these header lines are not confirmed on main.

Decision (Ahmed, relayed 2026-11-28): text-xs minimum in the Site Master grid and the Gantt; keep the density option. Changed: `SiteMasterGrid.tsx` (3), `SiteGantt.tsx` (1), `SitesTimeline.tsx` (1), `RegisterViews.tsx` timeline header (1). The avatar, badges and the identity chips are outside this item and keep their sizes. No contract, no migration, no new text. Connections: none.

## Done (verified 2026-12-09)

- `SiteMasterGrid.tsx` (3 spots) uses text-xs — verified on main.
- `SiteGantt.tsx` (1 spot) uses text-xs — verified on main.
