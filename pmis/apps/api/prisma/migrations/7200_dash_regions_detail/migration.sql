-- Regions card: applicable, done and plan counts per region and milestone (new key by_milestone_detail).
-- Additive. The existing by_milestone (reached counts) is unchanged. Plan = applicable milestones whose baseline is due by the
-- reference date, the same rule as the pipeline. The orchestrator hands the reference date through a transaction-local setting.

DO $$
DECLARE def text;
  m_call text := E'IF p_sections && ARRAY[''regions''] THEN out_ := out_ || jsonb_build_object(''regions'', public.dash_sec_regions(hl, true, rows_region)); END IF;';
  m_key text := E'''by_milestone'', coalesce((SELECT ms.by_ms FROM ms WHERE ms.region_id = r.region_id), ''{}''::jsonb)';
  r record;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p WHERE p.proname = 'dash_core' AND p.pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('dash.ref' IN def) = 0 AND position(m_call IN def) > 0 THEN
      EXECUTE replace(def, m_call, E'IF p_sections && ARRAY[''regions''] THEN PERFORM set_config(''dash.ref'', p_ref::text, true); out_ := out_ || jsonb_build_object(''regions'', public.dash_sec_regions(hl, true, rows_region)); END IF;');
    END IF;
  END LOOP;

  def := pg_get_functiondef('public.dash_sec_regions(jsonb,boolean,jsonb)'::regprocedure);
  IF position('by_milestone_detail' IN def) = 0 THEN
    IF position(m_key IN def) = 0 THEN RAISE EXCEPTION 'dash_sec_regions() has no by_milestone anchor to patch'; END IF;
    EXECUTE replace(def, m_key, m_key || E',\n      ''by_milestone_detail'', coalesce((SELECT jsonb_object_agg(d.code, jsonb_build_object(''applicable'', d.applicable, ''done'', d.done, ''plan'', d.plan))
        FROM (SELECT m.code, count(*) FILTER (WHERE m.state <> ''na'') AS applicable, count(*) FILTER (WHERE m.state = ''done'') AS done,
                count(*) FILTER (WHERE m.state <> ''na'' AND m.base IS NOT NULL AND m.base <= coalesce(nullif(current_setting(''dash.ref'', true), '''')::date, public.dash_local_date(now()))) AS plan
              FROM _dms m JOIN _dsite s3 ON s3.id = m.site_id AND NOT s3.cancelled WHERE s3.region_id = r.region_id GROUP BY m.code) d), ''{}''::jsonb)');
  END IF;
END $$;
