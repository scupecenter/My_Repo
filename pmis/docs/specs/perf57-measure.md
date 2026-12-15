# PERF-05 / PERF-07 — measurement at scale and N+1 limits (perf57)

Completes the safe-performance measurement already in carrier #3422 (api-perf
request measurement, percentiles, N+1 signal, warn-first budgets, regression
alerts, settings screen) with the two remaining items, in place:

- PERF-05: screen/API/DB/bundle measurement runs recorded only as proven when
  the dataset is at thousands-of-projects/sites scale (stored settings
  `perf57.measure`: minProjects/minSites/minSamples), p50/p95/p99 computed from
  samples, stored baselines, and a regression alert decision when p95 (or
  bundle KB) exceeds the baseline by both the configured ratio and delta, on
  the configured alert channels (in-app/email/SMS/WhatsApp).
- PERF-07: per-request/per-screen N+1 shape analysis with a repeated-shape
  threshold and per-request query-count / database-time limits; warn first,
  enforce only when the stored budgetMode says so. Shapes are sanitised
  templates/fingerprints only — sensitive parameter values are never logged
  or stored.

Stored hierarchical settings (global/tenant/project/role/user) with preview,
save, rollback and export; scoped records with links/events/audit; notification
outbox with DLQ; background trigger tick. Permissions are the real
admin.settings grid; scope is server-derived; a forged scope body is rejected.
Migration 12084 with identical mirror, RLS forced, no new permission key.
Surface: Settings > Data > API performance (Perf57Surface inside
ApiPerfSettings), routes under /settings/perf57.

Boundary (safe performance): no general cache, no optimistic update, no AI
streaming, no speculative index. Checking/audit/CI on the exact head, merging
and operational acceptance remain separate.
