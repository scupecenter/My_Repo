-- 8055_quality_blocking_itp_ready (AUD-RG-QI-ITP-READY-BLOCKING): the Quality register's calculated Blocking and the site's calculated ITP Ready.
-- Mirror: db/sql/8055_quality_blocking_itp_ready.sql (kept identical to prisma/migrations/8055_quality_blocking_itp_ready/migration.sql).
--
-- Stories RG-QI (D54, D33): Blocking is calculated, never typed: an unreleased Hold point, an NCR that is not closed, or an open Major snag blocks.
-- ITP Ready of a site is calculated from Quality Inspections: every Hold point of the site is released.
-- Before: nothing computed either value (the dashboard read data ->> 'blocking', which no code ever wrote).
--
-- Rule (one place, read by the API and available to every later reader):
--   * released / closed: the result is Approved, Cleared, Pass or N/A; or a Closed / Released Date is set and the result is not Rejected or Fail.
--   * Hold point (any record whose Point Type is Hold, not an NCR or a snag): blocks until released.
--   * NCR: blocks until closed.
--   * Snag: blocks while its severity is MAJOR or CRITICAL and the linked QC snag is open, fix uploaded or in review. A snag record without a linked QC snag falls back to
--     its own result and closing date.
--   * ITP Ready (site): no current, non-voided Quality record of the site is an unreleased Hold point. A site with no Hold point is ready (the rule reads "all Hold points released").
-- Additive: three read-only functions with the standard door block (owner pmis_definer, no PUBLIC execute, execute for pmis_definer and pmis_app). No table, permission, trigger or data change; nothing is stored, so a value never goes stale. Re-runnable.
CREATE OR REPLACE FUNCTION quality_is_released(p_data jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT lower(btrim(coalesce(p_data ->> 'result', ''))) IN ('approved', 'cleared', 'pass', 'n/a')
      OR (btrim(coalesce(p_data ->> 'closed_date', '')) <> '' AND lower(btrim(coalesce(p_data ->> 'result', ''))) NOT IN ('rejected', 'fail'))
$$;

CREATE OR REPLACE FUNCTION quality_is_blocking(p_record_type text, p_data jsonb, p_snag_status text DEFAULT NULL) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT CASE lower(coalesce(p_record_type, ''))
    WHEN 'ncr' THEN NOT public.quality_is_released(p_data)
    WHEN 'snag' THEN lower(btrim(coalesce(p_data ->> 'severity', ''))) IN ('major', 'critical')
                     AND CASE WHEN p_snag_status IS NULL THEN NOT public.quality_is_released(p_data)
                              ELSE p_snag_status IN ('open', 'fix_uploaded', 'in_review') END
    ELSE lower(btrim(coalesce(p_data ->> 'point_type', ''))) = 'hold' AND NOT public.quality_is_released(p_data)
  END
$$;

CREATE OR REPLACE FUNCTION quality_site_itp_ready(p_site uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.register_records q
    WHERE q.register_key = 'quality' AND q.site_id = p_site AND q.is_current AND q.state <> 'voided'
      AND lower(coalesce(q.record_type, '')) NOT IN ('ncr', 'snag')
      AND public.quality_is_blocking(q.record_type, q.data)
  )
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['quality_is_released(jsonb)', 'quality_is_blocking(text,jsonb,text)', 'quality_site_itp_ready(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
