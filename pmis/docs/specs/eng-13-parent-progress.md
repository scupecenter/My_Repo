# ENG-13: Parent/child progress roll-up

## Checked scope

Existing #586 already stores direct sub-tasks and returns their mean progress and done count through a parent-scoped read. Reuse it, do not add another hierarchy, parent link, table or write path. Existing #1118 linked checklist items are a separate engine, not children to count a second time.

Add one derived parent progress summary to task and register drawer headers. Source is the same active direct children visible in the sub-task tab. Equal child weights, rounded mean to a whole percent, done/total; no children means unavailable, not 0% or 100%. Done children remain in the denominator; removed children do not. Updating/removing a child invalidates the same read and refreshes the parent summary.

Settings > Screens > Interface: Parent progress, off by default; separate task-parent and register-parent switches, both initially on inside the disabled feature. Uses existing ui.features audited/versioned settings door, same write scope and reason. No new table, grant, RLS, permission, security or sandbox behavior.

Roll-up is derived progress only. It never changes workflow state, level, dates, SLA, approval, central Project Status, or counts the parent and children twice. Settings changes do not mutate business records. Do not copy Linear's automatic parent close into the approval engine.

Loading/error/unavailable are distinct; no stale zero. EN/AR, RTL and accessible progress semantics. The sub-task tab remains the place to inspect/edit children. Header summary links to that tab. Feature off means no extra child read for the header and no header summary.

## Benchmark, checked 2026-12-01

- Monday summarizes selected subitem columns on the parent. Reuse the existing child summary, do not introduce duplicate child data: https://support.monday.com/hc/en-us/articles/360011905480-All-about-subitems
- Linear has optional parent/sub-issue status automation. Here approval state stays separate: https://linear.app/docs/parent-and-sub-issues
- ClickUp sums parent/subtask estimates but excludes roll-up in workload views to avoid duplicate capacity demand. Keep display roll-up out of load accounting: https://help.clickup.com/hc/en-us/articles/7253583724695-Time-Estimates-Rollup
- Jira computes dynamic rolled-up estimates, separate from stored estimates. This feature likewise computes, never rewrites parent values: https://support.atlassian.com/jira-software-cloud/docs/how-advanced-roadmaps-rolls-up-estimates/
- ISDP progress management shows lowest-level task progress under activity groups and exposes progress as a configurable application. This summary stays configurable and tied to its source children: https://support.huaweicloud.com/usermanual-isdp/toctopics/zh-cn_topic_0000001702966028.html

## Acceptance

Settings off/on and task/record switches; equal weighting; empty children; removed/done children; query error/retry; scope follows existing parent gate; child update refresh; EN/AR key parity; no parent state/write operation; versioned Settings validation/audit; actual pixels in English and Arabic.

## Delivery

Local branch stacked on #586. No push while CI hold applies. Migration and contract numbers must be rescanned across all tips before publishing a draft PR.
