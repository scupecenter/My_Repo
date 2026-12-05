# Issues by cause dashboard card

Dashboard card `ops_issue_causes` (dashboard decision 6, item 2).

- Data: `GET /issues/stage-causes` (read only, computed, nothing stored). Every in-delivery site (not completed or cancelled, On-Air milestone MS6 not approved) with an open task gets one row. Its cause is the stopped task when something is late (SLA red) or blocked (rejected or suspended): the latest such task in workflow order, the same rule as `GET /issues/stopped-rows`. Otherwise its cause is its current task, the first open task in workflow order, state `on_track`. Sites with no open task are not counted.
- One source of categories: the category and reason of a task come from the existing map `issue_task_map` (Settings), whose values are the Settings lists IssueCategory and BlockerReason, the same lists the manual Issues register uses. Labels come from those lists. Open manual Issues register records are counted per category beside the computed count (`manual`). Renaming a category in Settings changes both.
- Card shows: sites counted, blocked, late, on track; one row per category with the computed count, blocked, late and the manual open issues; reasons as chips. A category links to `/sites?site_codes=...` (the sites of that category); the manual count links to the Issues register.
- Region scope: the caller's `issues` regions, as the stopped rows. Read only. No permission or scope logic changed.
- Settings: the card joins the card catalogue by migration 0980 (additive, patches `dashboard_settings_catalogue()` like 1050), so it is shown, hidden and ordered per tab in Settings > Dashboard. A tab layout that does not list it shows it at the end. The task to category map stays editable in Settings.
- Region filter: the dashboard region filter narrows the card through the optional `region_id` of `GET /issues/stage-causes` (it intersects the caller's `issues` regions, so it can only narrow). Sites with no open task are not counted.
