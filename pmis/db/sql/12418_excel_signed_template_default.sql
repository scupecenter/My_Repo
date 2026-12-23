-- 12418_excel_signed_template_default (security slice items 22-34, item 26 signed Excel
-- templates): a signed template identity is required by default and templates issued
-- before signing are refused by default. Both remain Settings switches
-- (Settings > Data > Imports > Excel security: require_signed_template /
-- allow_legacy_unsigned through admin_set_excel_security), so an admin who still holds
-- pre-signing templates re-allows them there with a reason and an audit row; nothing is
-- hard-coded. A stored setting an admin already edited (updated_by is not null) is never
-- rewritten: only the untouched seeded default flips. Mirror:
-- apps/api/prisma/migrations/12418_excel_signed_template_default/migration.sql
-- (byte-identical). Lexicographic order: 12418 runs after 10910/10920, which define
-- excel_security_cfg(); this file only redefines that defaults function and flips the
-- untouched seed, so a fresh database and an existing one converge.

CREATE OR REPLACE FUNCTION excel_security_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'imports.excel_security';
  RETURN '{"enabled": true, "require_signed_template": true, "allow_legacy_unsigned": false, "accept_compatible_versions": true, "compatible_version_lag": 5, "max_file_bytes": 5242880, "max_uncompressed_bytes": 41943040, "max_entries": 500, "max_sheets": 128, "max_rows_per_sheet": 100000, "max_columns_per_sheet": 512, "max_cell_chars": 32767, "max_cells_total": 2000000, "worker_enabled": true, "worker_timeout_ms": 15000, "worker_cpu_ms": 10000, "worker_memory_mb": 256, "worker_rss_mb": 512, "worker_max_concurrent": 2, "worker_queue_max": 32, "worker_queue_timeout_ms": 15000, "virus_scan_required": true, "scan_failure": "fail_closed", "rate_limit_per_minute": 10, "download_rate_limit_per_minute": 10, "retention_days": 30, "audit_rejections": true, "audit_acceptances": true}'::jsonb
         || coalesce(v, '{}'::jsonb);
END $$;

UPDATE public.settings
   SET value = value || '{"require_signed_template": true, "allow_legacy_unsigned": false}'::jsonb,
       updated_at = now()
 WHERE key = 'imports.excel_security'
   AND updated_by IS NULL
   AND coalesce((value ->> 'require_signed_template')::boolean, false) = false
   AND coalesce((value ->> 'allow_legacy_unsigned')::boolean, true) = true;
