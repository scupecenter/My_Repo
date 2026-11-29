# Dashboard filter reaches every card (DB-B2)

The dashboard filter bar already drives the headline, follow-up (ops), F13, Project Status by phase and the map. This closes the rest:

- Issues trend: `GET /dashboard/issues-trend?region_id=` (optional, 1 to 7, 422 outside). It only narrows the caller's own issues regions (`wf_actor_regions`); a region the caller does not have gives `available: false`. Never widens. No SQL change, no migration.
- Project Status snapshots (S-curve card): the existing `region_id` parameter of `GET /project-status/snapshots` is now sent from the filter.
- Region health card: narrowed to the filtered region in the browser (the server already limits it to the caller's regions).
- Sparklines: already per region row, so they follow the filtered rows of the cards that show them.
- The Site health card (#591) is not on main yet; it gets the same region filter in that PR's follow-up.
- Other filter fields (cluster, scenario, stream, phase) have no meaning for these series (they are by region or by week), so they are not sent; each card keeps the whole of what it shows within the chosen region.
- No permission or scope logic changed.
