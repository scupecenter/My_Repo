# TabList rollout (MO-3 part 3)

Seven tab strips move onto `TabList` (the sliding underline of #1021): My Work Daily Plan, Dashboard sections, Delegation states, Roles, Site sections, Template mapping, Batch review. They were pill buttons, so they take the underline look of the other tab strips (selected = accent underline, others muted). Roles, test ids, `aria-selected` and click behaviour are unchanged.

Done 7 of 7 pill-style strips found with `role="tablist"` outside `TabList`. Left as they are: `NotificationPanel` and `SavedViews` (a filter chip row and a menu, not page tabs), `PeopleAdmin` (already on TabList).
