-- O&M metrics (migration 999748, PR6): om_metric_snapshots is definer-only
-- with FORCE RLS; the computation helper is internal; reports fail closed
-- while the switch is off. Every case is rolled back.

-- @case OM6-01
-- @title SELECT from om_metric_snapshots directly is refused
-- @category om-metrics
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_metric_snapshots;
-- @end

-- @case OM6-02
-- @title Even the System Admin cannot INSERT a forged snapshot directly
-- @category om-metrics
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO om_metric_snapshots (project_id, period_from, period_to, metrics)
SELECT id, now() - interval '1 day', now(), '{"uptime_pct":100}'::jsonb FROM projects LIMIT 1;
-- @end

-- @case OM6-03
-- @title UPDATE of a snapshot (rewriting uptime) is refused
-- @category om-metrics
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE om_metric_snapshots SET metrics = '{"uptime_pct":100}'::jsonb;
-- @end

-- @case OM6-04
-- @title The internal computation helper is not callable by the app role
-- @category om-metrics
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT om_metrics_compute(NULL, now() - interval '1 day', now());
-- @end

-- @case OM6-05
-- @title A metrics report while O&M metrics are off is refused (fail closed)
-- @category om-metrics
-- @actor ADMIN
-- @region *
-- @expect error P0001 action_forbidden
SELECT om_metrics_report((SELECT id FROM projects LIMIT 1), now() - interval '1 day', now());
-- @end

-- @case OM6-06
-- @title A snapshot while O&M metrics are off is refused (fail closed)
-- @category om-metrics
-- @actor ADMIN
-- @region *
-- @expect error P0001 action_forbidden
SELECT om_metrics_snapshot((SELECT id FROM projects LIMIT 1), now() - interval '1 day', now());
-- @end
-- @case OM6-07
-- @title The one computation engine is not callable by the app role
-- @category om-metrics
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT om_metrics_engine('{"from":"2026-01-01","to":"2026-02-01"}'::jsonb);
-- @end
-- @case OM6-08
-- @title Per-stream ingest writers are internal; only the one OFF door is granted
-- @category om-metrics
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT om_kpi_ingest_noc('{"source_ref":"x","region_id":1}'::jsonb);
-- @end
