# K7b: automatic month-end freeze of the company score (option 1 built, migration 1600)

Status: option 1 is built in migration 1600 and `contractors/company-score-freeze.job.ts`. Notes on the build: the function returns per company measures and, for the flow, one aggregate per company and site (task counts, late counts, first start, first assignment, site access date); no task, issue or snag row leaves it. The pure score steps moved to `company-score.core.ts` and are shared with the screens. The job registry row `company_score_freeze` switches it off. The writer accepts only the month that has just ended.

Original design text follows.

## Why it is not in K7
K7 (migration 1181) keeps one frozen row per company and month, written by the manual admin freeze (`POST /reports/company-score/freeze`). A first K7 version also froze the month from the daily job. It failed deterministically on any database with data: the daily job context has no person, so `app_ctx_rset()` returns an empty region set, RLS (`app_region_read`) hides every row of `task_instances`, `issues`, `register_records` and `permit_records`, and the score would be computed from nothing. A row-count probe caught this and aborted the job, so no frozen month was ever written. The probe stays the rule: a score built from rows the job could not see must never be stored.

## Facts about the current mechanism
- The region set of a transaction is derived inside `app_begin_context` (migration 0069) from the person, and signed with an HMAC. The caller cannot supply regions.
- A job context has `via = job`, a job name and no person, so its region set is empty (nothing visible).
- Other daily steps (alerts, notices) read through SECURITY DEFINER functions, not through the job context.

## Options
1. Definer read of the score inputs (recommended). One SECURITY DEFINER, STABLE, read-only SQL function returns the per-company measures the K5 engine needs (counts and dates from the four tables, aggregated per company and month, no row-level data). It checks `app.via = 'job'` and `app.job_name = 'company_score_freeze'` inside the function. The API feeds that result into the same K5 engine code that scores live companies, then writes with the existing `company_score_freeze_job`. Impact: no change to RLS, no change to context signing, no new reader of rows outside this function. Cost: the engine must take its inputs from a function result instead of from table reads (a refactor of the input step, with a parity test that live and job scores are equal for the same data).
2. Job-scoped all-region read in the context. `app_begin_context` gives region set `{-1}` when `via = job` and the job name is in a fixed allowlist. Impact: it changes the context derivation that every request uses, and any code that runs under that job name reads all regions. This is the widest change and is not recommended.
3. Keep the freeze manual. No change; a System Admin freezes each month from Settings.

## Safety rules for option 1
- Read only: the function is STABLE and has no writes; the freeze write stays in `company_score_freeze_job`, which accepts only the job context.
- The function returns aggregates per company, not rows, and only the measures the engine already uses.
- The row-count probe stays: it compares the counts the function used with the real counts and aborts the run on any mismatch (`job_failed` alert).
- A month already frozen is skipped (existing `company_score_period_frozen`).
- EXECUTE only for the definer role and the API role; revoked from PUBLIC. No grant to the app role on the underlying tables.

## Tests to write when built
- Job freezes the month that ended, once; a second run writes nothing.
- Job score equals the live score for the same company and data.
- The app role cannot call the function outside the job context.
- Probe mismatch aborts and raises `job_failed`.
- Data reset: nothing new (the table is already classified).

## Security impact (summary)
Option 1: one new definer read function, scoped by job name, aggregates only. Option 2: changes the signed-context rules. Option 3: none. Whichever is chosen needs the owner's explicit approval before it is marked ready or merged.
