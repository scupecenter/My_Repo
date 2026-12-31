-- FEAT-03: assets, O&M tickets and PM plans point at real tables.
-- 999624 registered asset -> assets, om_ticket -> om_tickets and
-- pm_plan -> pm_plans; none of those tables exists on main (real:
-- asset_lifecycle, om_pm_plans; om_tickets lands with the O&M
-- carrier #4463), so entity_ref('asset', ...) raised
-- relation "public.assets" does not exist and the generic page,
-- linking and the related panel failed or stayed empty.
-- 1. asset -> asset_lifecycle (label code + title_en, region through
--    site_id, module assets); pm_plan -> om_pm_plans (label code +
--    title_en, region_id column); om_ticket stays registered but
--    inactive until om_tickets exists, then activates itself on the
--    next run of this migration order (carrier re-asserts in Phase B).
-- 2. entity_ref / entity_ref_valid return nothing/false when the
--    kind's table is absent (to_regclass guard), never raise.
-- 3. CI: tools/checks/check-entity-kinds.mjs + LINK-15 smoke assert
--    every active kind has a table; expressions below name only
--    columns that exist on the real tables.
-- 4. AssetDetail shows the related panel (web, same PR).
-- Activation: Settings > Registers > Entity kinds (existing).
-- Mirror: db/sql/202612312332_feat03_entity_kinds_real_tables.sql
-- (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE public.entity_kinds SET
  source_table = 'asset_lifecycle',
  label_expr = 't.code || '' '' || t.title_en',
  state_expr = 't.status',
  site_expr = 't.site_id::text',
  region_expr = '(SELECT s.region_id FROM public.sites s WHERE s.id = t.site_id)',
  module_key = 'assets',
  href_template = '/assets/{id}',
  has_related = true, is_active = true,
  version = version + 1, updated_at = now()
WHERE kind = 'asset';

UPDATE public.entity_kinds SET
  source_table = 'om_pm_plans',
  label_expr = 't.code || '' '' || t.title_en',
  state_expr = 't.status',
  site_expr = 't.site_id::text',
  region_expr = 't.region_id',
  module_key = 'assets',
  href_template = '/om/pm-plans/{id}',
  has_related = true, is_active = true,
  version = version + 1, updated_at = now()
WHERE kind = 'pm_plan';

UPDATE public.entity_kinds SET
  is_active = to_regclass('public.om_tickets') IS NOT NULL,
  version = version + 1, updated_at = now()
WHERE kind = 'om_ticket';

-- Resolver: same contract as 921, plus the missing-table guard.
CREATE OR REPLACE FUNCTION public.entity_ref(p_kind text, p_id uuid)
RETURNS TABLE (kind text, id uuid, label text, state text, site_id uuid, region_id integer, href text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.entity_kinds%ROWTYPE; r record; sql text;
BEGIN
  -- Definer door (sham_app holds no SELECT on asset_lifecycle /
  -- om_pm_plans: those tables are definer-door only), so the caller
  -- must be an authenticated actor or a named background job.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RETURN;
  END IF;
  SELECT * INTO k FROM public.entity_kinds e WHERE e.kind = p_kind AND e.is_active;
  IF NOT FOUND THEN RETURN; END IF;
  IF to_regclass('public.' || k.source_table) IS NULL THEN RETURN; END IF;
  sql := format('SELECT (%s)::text AS label, (%s)::text AS state, (%s)::text AS site_id, (%s)::int AS region_id FROM public.%I t WHERE t.%I = $1%s LIMIT 1',
    k.label_expr, coalesce(k.state_expr, 'NULL::text'), coalesce(k.site_expr, 'NULL::text'), coalesce(k.region_expr, 'NULL::int'),
    k.source_table, k.id_column, coalesce(' AND ' || k.where_extra, ''));
  EXECUTE sql INTO r USING p_id;
  IF r IS NULL THEN RETURN; END IF;
  kind := k.kind; id := p_id; label := r.label; state := r.state; site_id := r.site_id::uuid; region_id := r.region_id;
  href := CASE WHEN k.href_template IS NULL THEN NULL ELSE replace(replace(k.href_template, '{id}', p_id::text), '{site_id}', coalesce(r.site_id, '')) END;
  RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION public.entity_ref_valid(p_kind text, p_id text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k record; ok boolean;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RETURN false;
  END IF;
  SELECT * INTO k FROM public.entity_kinds
   WHERE is_active AND (kind = p_kind OR source_table = p_kind) LIMIT 1;
  IF NOT FOUND OR p_id IS NULL OR btrim(p_id) = '' THEN RETURN false; END IF;
  IF to_regclass('public.' || k.source_table) IS NULL THEN RETURN false; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I t WHERE t.%I::text = $1)', k.source_table, k.id_column)
    INTO ok USING p_id;
  RETURN coalesce(ok, false);
END $$;

DO $$ DECLARE f text; BEGIN
  REVOKE ALL ON FUNCTION public.entity_ref(text, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.entity_ref_valid(text, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.entity_ref(text, uuid) OWNER TO sham_definer;
    ALTER FUNCTION public.entity_ref_valid(text, text) OWNER TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.entity_ref(text, uuid) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.entity_ref_valid(text, text) TO sham_app;
  END IF;
END $$;

-- Self-check: the three repaired kinds are exactly as declared.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.entity_kinds
                  WHERE kind = 'asset' AND source_table = 'asset_lifecycle' AND is_active) THEN
    RAISE EXCEPTION 'FEAT-03: asset kind not repaired';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.entity_kinds
                  WHERE kind = 'pm_plan' AND source_table = 'om_pm_plans' AND is_active) THEN
    RAISE EXCEPTION 'FEAT-03: pm_plan kind not repaired';
  END IF;
  IF EXISTS (SELECT 1 FROM public.entity_kinds
              WHERE kind = 'om_ticket' AND is_active
                AND to_regclass('public.om_tickets') IS NULL) THEN
    RAISE EXCEPTION 'FEAT-03: om_ticket active without its table';
  END IF;
END $$;
