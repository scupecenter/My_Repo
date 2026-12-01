# ENG-11: task Gantt with dependencies and critical path (site page)

Request: Ahmed, relayed 2026-12-01 ("Gantt view with task dependencies and critical path"). Read-only view. Nothing here edits dates, tasks,
predecessors or permissions.

## 1. What exists (audit, live files on main)

| Piece | Where | State |
| --- | --- | --- |
| Stage timeline | `SiteGantt.tsx`, `lib/gantt.ts` (`buildGantt`) | On main. One row per **pipeline node** (milestone or gate) with baseline, planned, actual dots and a today line. Dependencies are only "each node waits for the one before it in the workflow order", drawn as a thin line, red when dated before it. No task rows, no critical path. |
| Network layout | `SiteNetwork.tsx` (C-092) | On main. The same nodes and the same linear order as boxes and arrows. |
| Task predecessors | table `task_predecessors(task_def_id, predecessor_id)`, edited in the workflow editor (`/workflow/versions/{v}/tasks/{code}/predecessors`, cycles refused), enforced by the lock rule (`predecessor_not_approved`) | On main. **The real dependency graph.** It is not exposed to the site page: only the admin editor reads it, plus `lockReasons` / `blockedBy`, which list the open predecessors of one locked task. |
| Task dates | `TaskSummary.planned_date`, `actual_date`, `sla.start_date`, `sla.due_date`, `sla.min_wd`/`max_wd`, `state` (`GET /sites/{id}/tasks`) | On main. |
| Critical path / slack | nowhere | **Does not exist.** The graph and the dates exist; the computation and the view do not. |
| Task-level Gantt | nowhere | Does not exist. |

So ENG-11 adds: (a) a read endpoint that returns the site's task graph, (b) a pure critical-path function, (c) a "Tasks" layout on the existing site
Gantt card. It reuses `SiteGantt`, `pos`/day helpers of `lib/gantt.ts`, the site visibility of `listSiteTasks`, the SLA dates the task grid already
shows, and the `ui.features` mechanism for the switch.

## 2. Benchmark (public help pages, 2026-12-01)

- **monday.com**: Gantt view with dependencies and a critical path (Pro and Enterprise): the longest-duration chain, highlighted. support.monday.com "Critical Path for the Gantt Chart".
- **ClickUp**: Gantt toolbar toggle "Critical Path" highlights the longest chain of dependent tasks that fixes the end date; "Slack Time" shows how far a task can slip. help.clickup.com "Critical Path and Slack Time".
- **Jira (Advanced Roadmaps / Plans)**: timeline shows dependency lines and flags those that conflict with dates; no native critical path (community thread asks for one). support.atlassian.com "Change how your plan timeline displays dependencies".
- **Linear**: project timeline with blocked/blocking dependencies drawn between projects; the changelog says it helps spot blockers and critical paths; no computed critical path. linear.app/docs/project-dependencies.
- **ISDP (Huawei Integrated Service Delivery Platform)**: plan management page with list/Gantt switch and activities; site delivery plans from imported network plans. support.huaweicloud.com ISDP "Manage plan".

Takeaways used: a toggle (not always on) that highlights the longest dependent chain; slack shown per task; dependency lines that turn red on a date conflict (already in SiteGantt); read-only, since dates change only through the change flow.

## 3. Design

### 3.1 Data: `GET /sites/{site_id}/task-edges` (read only, contract 0.15.1450)

Returns only the edges: `{ edges: [{ from, to }] }` as task codes, the `task_predecessors` of the site's workflow version between tasks that exist on the site and are not `na` or `skipped`. The nodes and their dates are **not** repeated: the web reads them from `GET /sites/{id}/tasks` (`planned_date`, `actual_date`, SLA `start_date` and `due_date`, `state`), which the task grid already uses, so the dates cannot disagree with the grid.

- Same visibility as `listSiteTasks` (the site read right and region scope; a site outside the caller's regions is 404). It reads `task_instances`, `task_definitions` and `task_predecessors` in the user-context transaction, like `lockReasons` in `task-view.service.ts`. **No new table, grant, EXECUTE, RLS or permission.**
- A task with no date is a node without a bar (it takes no part in a path and its edges are ignored).

### 3.2 Critical path (pure function, `lib/criticalPath.ts`, no server logic)

- Bar of a task: start = SLA `start_date`, else the latest end of its predecessors, else its own end; end = `actual_date`, else `planned_date`, else SLA `due_date`. Calendar days (the card is a picture, not a schedule; the working-day calendar stays in the SLA engine). A task with no end has no bar and is not on any path.
- Forward pass: earliest finish = the bar's end. Backward pass from the latest end of the site: latest finish of a task = the earliest start among its successors' bars. **Slack** = latest finish - earliest finish, in days (never below 0 on a date-consistent site).
- **Critical path** = the tasks with zero slack that lie on a chain of edges ending at the latest end; open (not approved) tasks only count as "to do"; approved tasks keep their bar but are drawn done. Ties are all shown.
- Date conflicts (a successor starting before its predecessor ends) are drawn as in `SiteGantt` (red) and counted in the card title; they are excluded from the slack computation so one bad date cannot hide the rest.
- Cycles cannot exist (the editor refuses them); the function still guards against one and returns no path rather than looping.

### 3.3 Web

- `SiteGantt` card gets a third layout beside Timeline and Network: **Tasks**: one row per task grouped by stage, a bar from start to end, a done fill for approved, dependency lines predecessor to successor (red on conflict), the today line, and a "Critical path" toggle that highlights the critical tasks and shows each task's slack in its tooltip.
- Fetched when the Tasks layout is opened, never polled. Phone: the layout scrolls horizontally with the label column fixed; logical insets, RTL (the track stays left to right like the timeline).
- Row actions reuse the Gantt row context menu (`data-ctx`); a row opens the task like the task grid does.
- EN/AR, every control with a title and aria-label.

### 3.4 Settings

`ui.features` section `site_gantt` {`tasks`, `critical_path`}, both **default off**, in Settings > Screens > (the card next to the Tables ones): `tasks` shows the Tasks layout, `critical_path` shows its toggle. Off removes the layout and the endpoint is never called. Migration (number above 1443, re-scanned across all remote tips before the push): in-place seed and validator patch like 1373, no owner/revoke/grant statement.

### 3.5 Security notes

Read-only, same scope as the task grid, GET only, capped (one site, its task count), no write path, no permission, visibility or audit change. No new grant, RLS, table or sandbox item.

## 4. Excluded and follow-ups

Editing dates or predecessors from the chart (dates change only through the change flow), drag to reschedule, working-day calendar in the bars, cross-site or portfolio critical path, baseline bars per task (the task has no baseline date, only milestones do), resource levelling, export of the chart.

## 5. Batches

1. **a** API `task-edges` + contract + API tests (404, na/skipped left out, edges only between live tasks).
2. **b** `lib/criticalPath.ts` + unit tests (chain, parallel branches, ties, conflict, cycle guard, no dates).
3. **c** Tasks layout + toggle in `SiteGantt`, Settings card + migration, EN/AR, vitest + Playwright, docs.
