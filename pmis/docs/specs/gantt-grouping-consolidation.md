# Gantt grouping consolidation (item 28, staged, L)

One grouping mechanism for the site timeline area instead of four. The four today: the pipeline order of `buildGantt`, the task grid's stages, the streams, and the CW/TE/O&M views. Board swimlanes are out of scope: they group sites, not tasks.

## Stage 1 - built (web only, no DB, no contract)

One shared graph builder `taskGraph` (`lib/criticalPath.ts`): the Timeline, Network and Tasks layouts all group and order by the task grid's stages and read the same graph - nodes from the live tasks, edges from the workflow's `task_predecessors`, the stage graph rolled up once, the critical path and the critical stages from the same pass. `na` and `skipped` tasks never take part (matches the task-edges endpoint).

## Stage 2 - built (web only, no DB, no contract)

One row source for the Timeline: `orderByStages` (`lib/gantt.ts`) orders the Timeline rows by the task grid's stage order while the dates stay the pipeline's baseline/planned/actual. The sequential "each stage waits for the one before it" fallback remains only for sites whose task Gantt is off.

## Stage 3 - built (web only, no DB, no contract change)

Goal: streams and views stop being their own groupings and become filters over the one stage grouping.

Current contract state:
- `GET /sites/{site_id}/tasks` (`listSiteTasks`) takes `stream` (only the stages of this stream) and `view` (ViewCode; 0.4.7: "a view groups tasks, not whole stages; the result is the tasks in both" when combined with a stream). The answer carries `streams` (definitions), `views` (definitions with the stages and tasks in force) and `stages` (the grouping).
- `GET /sites/{site_id}/task-edges` (0.15.1458) is already grouping-neutral.

What the build found: the server already narrows within the stage grouping - the `stages` answer of `listSiteTasks` stays grouped by stage under both `stream` and `view` (the `views` array carries the definitions, not a grouping). So no contract change was needed; the change is web-only: every Gantt layout (`SiteGantt`, the Tasks layout `SiteTaskGantt`) now takes the page's `stream`/`view` and reads the same narrowed, stage-grouped grid as the list. The earlier reading that `view` regroups server-side was wrong; the notes below stay as the record of the contract look:
1. `listSiteTasks`: the `view` parameter changes semantics - it narrows the returned tasks to the tasks of that view, but the answer stays grouped by stage in every case (stages left empty by the narrowing are dropped). Before, the answer regrouped by the view. This is the one non-additive line of the stage; the web Screens that render a view grouping change in the same PR, so nothing shipped keeps the old reading.
2. `stream` keeps its name and values and only narrows: the stages of the other streams are left out, the stage grouping is unchanged (this is already its documented behaviour; no change, stated for completeness).
3. The `views` and `streams` definition arrays stay in the answer so a screen can offer the filters without a second call.
4. 422 codes unchanged (`validation_failed` for an unknown stream or view).

Web changes in the same PR: the site task grid and the Gantt Tasks layout render the stage grouping in all cases; stream and view become filter controls over it (the view regroup rendering is removed); saved views keep `stream`/`view` as quick parameters, now read as filters.

Excluded: renaming or removing the parameters (kept for compatibility), changing the `views`/`streams` definitions, board swimlanes (group sites), any migration, grant or permission change.
