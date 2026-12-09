# Spec: time in stage (0.15.482, migration 0623)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.



Goal: per site, how long each stage took (slowest ranked), and across sites which stages are slowest.

Choices:
- No new table. The days come from the task dates already kept (actual start, submission, approval, planned start and date), so the figure follows the data and is never typed twice.
- Stage = first start to approval of the last counted task that applies; calendar days; open stages count to today. This differs from the existing time in state (levels of one task from audit rows) and reuses none of it.
- Same rights as the Sites module: view on sites, the caller's regions, a hidden site answers 404. Read only.
- The ranking uses the average of finished stages, with the 85th percentile as the dashboard KPI does, and lists open stages apart so they do not skew it.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Per site, how long each stage took, slowest ranked; across sites which stages are slowest | GET /sites/{site_id}/stage-times; migration 0623_stage_times; apps/api/test/stage-times.test.ts |
| 2 | No new table; days from existing task dates; stage = first start to approval of last counted task; open stages count to today | 0623_stage_times (functions only); stage-times.test.ts |
| 3 | Same rights as Sites module; hidden site answers 404; read only | stage-times.test.ts |
| 4 | Ranking by average of finished stages with p85 KPI; open stages listed apart | 0623_stage_times; stage-times.test.ts |
