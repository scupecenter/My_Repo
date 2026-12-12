# CP-05: every task inherits its predecessor's actual date on start

Date: 2026-12-05. Owner: Registers agent. Status: ready PR; auditor verifies.

## Why

Joint review row CP-05 (deep-review-63): E-21 verdicts the D6 <- D5 (TE MOS) start-date default per spec, but the
mechanism is general. `task_predecessors` links every task to its predecessors and the lock code resolves them for
all tasks, yet `wf_start` defaulted every start to today (`coalesce(p_start, cal_today())`), so the start date was
typed by hand on every predecessor-linked task.

## What

- New migration `8007_predecessor_start_default` (byte-identical mirror in prisma migrations):
  - `wf_predecessor_start(uuid)`: the latest actual date of the approved (or na / skipped) predecessors of the task
    on its site, else NULL. Same joins as the lock-reason code. Definer-owned (0155 convention).
  - `wf_start` redefined (0085 body kept; the ONLY change is marked 4131): the default is now
    `coalesce(p_start, public.wf_predecessor_start(p_task), public.cal_today())`.
- `task-view.service.ts`: the shared task select and `TaskSummaryDto` gain `suggested_start`; `TaskDetailDto`
  inherits it. Contract `TaskSummary` gains it (`version:` line untouched).
- `TaskDrawer`: the start field shows the suggested start as the prefilled value (badge, EN + AR) until a date is
  typed; the start action still sends no date, so the server computes the same default.
- Tests: `apps/api/test/predecessor-start-default.test.ts` (CI Postgres): the approved predecessor's date is
  suggested and used; an explicit date wins; no approved predecessor = today and `suggested_start` null.

## Not in scope

Changing E-21's D6/D5 verdict, milestone auto-dates (0.15.269), and the submit-side actual-date default (A5).
