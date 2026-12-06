# U-05: one scheduler registry for every background loop (migration 3912)

## Scope
- Nine codes join `job_registry` (1097), default ON: `mail_queue`, `web_push`, `document_text`, `outbound_webhooks`, `export_schedules`, `import_resume`, `job_purge`, `historical_waiver`, `daily_plan`.
- `apps/api/src/jobs/job-gate.ts` is the one `jobEnabled(db, code)` helper (a missing row or a read error means ON). `jobs.service.ts` now calls it too, so the original nine ticks and the new ones ask the same question. Each timer in mail, push, documents, outbound, export schedules, import jobs and job-runs asks it before a pass.
- The cadence check allows `minutes`. The existing toggle panel (Logs > Job runs, `job_registry_json`, `admin_save_job_registry`) lists and switches all eighteen, audited as before.

## Not registered, always on
Alert evaluation, the backup-missing check and the data-reset cool-off notice (safety loops), and the ops limits refresh (a read cache).

## Excluded
- One `job_runs` row per pass: already written for mail_queue (`mail_send`), import_resume (`import_batch_resume`), job_purge (`log_purge`), historical_waiver (`historical_waiver_expire`) and daily_plan (`daily_plan`). Added here for export_schedules: a pass with schedules due writes one `export_schedules` row (rows = schedules due, detail.started, failed when none could start). The other loops (web_push, document_text, outbound_webhooks) keep their own delivery history tables; no pass row is needed for them because a pass with nothing to do is not a run.

## Rollout
Additive. Default ON changes nothing. No table, RLS, grant, role or permission key. Switching a code off needs the same admin.settings right as before.
