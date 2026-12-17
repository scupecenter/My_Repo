-- Slow-query evidence report (read-only). See docs/ops/perf-budgets.md.
--
-- Purpose: decide index candidates from measured evidence only. This file
-- creates nothing and changes nothing; it only reads statistics views.
--
-- Prerequisite (operator step, not a migration, because it needs a restart):
--   shared_preload_libraries = 'pg_stat_statements'   -- postgresql.conf
--   CREATE EXTENSION IF NOT EXISTS pg_stat_statements; -- once, per database
-- Until that is done, section 1 reports the extension as missing and the
-- remaining sections still run. Do not add an index without this evidence
-- plus the before/after plan and write-cost measurements in the ops doc.
--
-- Run:  psql "$DATABASE_URL" -f tools/perf/slow-query-report.sql

\echo '== 0. Is pg_stat_statements available? =='
SELECT extname, extversion FROM pg_extension WHERE extname = 'pg_stat_statements';
SELECT name, setting FROM pg_settings WHERE name = 'shared_preload_libraries';

\echo '== 1. Slowest statements by total time (candidate thresholds in perf-budgets.json) =='
-- Guarded so the report still runs when the extension is not installed yet.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements') THEN
    RAISE NOTICE 'pg_stat_statements is installed: run section 1b below.';
  ELSE
    RAISE NOTICE 'pg_stat_statements is NOT installed: no slow-query evidence yet, so no index candidate can be accepted.';
  END IF;
END $$;

-- 1b. Uncomment/run after the extension exists. Thresholds mirror
-- perf-budgets.json slowQuery.candidateThresholds (calls >= 100,
-- mean >= 50 ms); total share is computed against all recorded time.
-- SELECT
--   calls,
--   round(mean_exec_time::numeric, 1)  AS mean_ms,
--   round(total_exec_time::numeric, 1) AS total_ms,
--   round((100 * total_exec_time / sum(total_exec_time) OVER ())::numeric, 2) AS total_share_pct,
--   rows,
--   shared_blks_hit, shared_blks_read,
--   left(regexp_replace(query, '\s+', ' ', 'g'), 300) AS query
-- FROM pg_stat_statements
-- WHERE calls >= 100 AND mean_exec_time >= 50
-- ORDER BY total_exec_time DESC
-- LIMIT 30;

\echo '== 2. Table read/write balance (write cost an index would add to) =='
SELECT
  relname,
  seq_scan, idx_scan,
  n_tup_ins, n_tup_upd, n_tup_del,
  pg_size_pretty(pg_total_relation_size(relid)) AS total_size,
  pg_size_pretty(pg_indexes_size(relid))        AS indexes_size
FROM pg_stat_user_tables
ORDER BY pg_total_relation_size(relid) DESC
LIMIT 30;

\echo '== 3. Existing indexes: use, size, and never-used candidates for removal =='
SELECT
  relname AS table_name,
  indexrelname AS index_name,
  idx_scan,
  idx_tup_read, idx_tup_fetch,
  pg_size_pretty(pg_relation_size(indexrelid)) AS index_size
FROM pg_stat_user_indexes
ORDER BY idx_scan ASC, pg_relation_size(indexrelid) DESC
LIMIT 50;

\echo '== 4. Statistics freshness (reset times bound what the evidence covers) =='
SELECT datname, stats_reset FROM pg_stat_database WHERE datname = current_database();
