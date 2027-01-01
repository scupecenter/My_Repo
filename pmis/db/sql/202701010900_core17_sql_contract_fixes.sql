-- 202701010900_core17_sql_contract_fixes (CORE-17): the live API/SQL
-- contract gate and plpgsql_check on the fresh database found real faults
-- behind the checker's false positives; this migration fixes the faults,
-- never the gate. (1) integration_links is a closed door table (RLS, no
-- policy) yet the ERP health job updated it directly as sham_app, so the
-- health snapshot silently updated 0 rows: a definer door now stores it,
-- gated on the signed integration_health job context (or a system admin).
-- (2) entity_ref's untyped record and (3) the plc22 steering-decide core's
-- untyped gate record, both rightly rejected by plpgsql_check, are
-- scalarised/typed with identical behaviour. The remaining plpgsql_check
-- faults are fixed in 202612312102_core17_plpgsql_fixes.
-- Mirror: db/sql/202701010900_core17_sql_contract_fixes.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- (1) Health snapshot door for the closed integration_links table.
CREATE OR REPLACE FUNCTION public.integration_link_health_store(p_link uuid, p_health jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'integration_health'
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'integration_link_health_store: integration_health job or system admin required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_health IS NULL OR jsonb_typeof(p_health) <> 'object' THEN
    RAISE EXCEPTION 'integration_link_health_store: health snapshot must be an object'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.integration_links SET health = p_health, updated_at = now() WHERE id = p_link;
  RETURN FOUND;
END $$;
DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.integration_link_health_store(uuid, jsonb) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.integration_link_health_store(uuid, jsonb) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO sham_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO pmis_app';
  END IF;
END $$;

-- (2) entity_ref read its dynamic row into an untyped record; scalarise it
-- with identical behaviour (plpgsql_check: record "r" is not assigned yet).
CREATE OR REPLACE FUNCTION public.entity_ref(p_kind text, p_id uuid) RETURNS TABLE (kind text, id uuid, label text, state text, site_id uuid, region_id integer, href text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE k public.entity_kinds%ROWTYPE; sql text; v_label text; v_state text; v_site_id text; v_region_id integer; v_rows integer;
BEGIN
  SELECT * INTO k FROM public.entity_kinds e WHERE e.kind = p_kind AND e.is_active;
  IF NOT FOUND THEN RETURN; END IF;
  sql := format('SELECT (%s)::text AS label, (%s)::text AS state, (%s)::text AS site_id, (%s)::int AS region_id FROM public.%I t WHERE t.%I = $1%s LIMIT 1',
    k.label_expr, coalesce(k.state_expr, 'NULL::text'), coalesce(k.site_expr, 'NULL::text'), coalesce(k.region_expr, 'NULL::int'),
    k.source_table, k.id_column, coalesce(' AND ' || k.where_extra, ''));
  EXECUTE sql INTO v_label, v_state, v_site_id, v_region_id USING p_id;
  -- EXECUTE does not set FOUND: test the row count it leaves behind.
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RETURN; END IF;
  kind := k.kind; id := p_id; label := v_label; state := v_state; site_id := v_site_id::uuid; region_id := v_region_id;
  href := CASE WHEN k.href_template IS NULL THEN NULL ELSE replace(replace(k.href_template, '{id}', p_id::text), '{site_id}', coalesce(v_site_id, '')) END;
  RETURN NEXT;
END $$;

-- The plc22 steering-decide core still declares its gate row as an untyped
-- record (the table sorted after its carrier); type it in place from the
-- live definition so every other line stays byte-identical.
DO $$
DECLARE def text; nd text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'plc22_initiation_steering_decide_arc19_core';
  IF def IS NULL THEN RAISE EXCEPTION 'plc22 core not found'; END IF;
  nd := replace(def, 'gate record;', 'gate public.pmo_stage_gate_decisions%ROWTYPE;');
  IF nd = def THEN RAISE EXCEPTION 'plc22 core gate declaration anchor not found'; END IF;
  EXECUTE nd;
END $$;

