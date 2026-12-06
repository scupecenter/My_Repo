# Report2 A1/A2: worker process role and complete job registry (8040)

- `PROCESS_ROLE=api|worker|all` (default `all`, unchanged single process): `api` serves HTTP with no loop timers, `worker` runs every loop and opens no HTTP port.
- Migration 8040 seeds every missing background loop into `job_registry` (31 codes, default ON, cadence `minutes`); timers ask the shared gate, Settings switch with reason, version and audit as before.
- The five passes without a `job_runs` row (dashboard snapshot, contractor alerts, SLA escalation, scheduled exports, data-reset cool-off) now record one row per pass.
- External channels (SMTP, web push, outbound, weather, OCR) keep their OFF defaults.
- عملية عامل منفصلة وسجل مهام مكتمل مع سجل تشغيل لكل مرور، والإعدادات الافتراضية الخارجية مغلقة.
