-- 3823_gecol_order_impact (contract 0.15.3823): the affected-preview of the GECOL order warnings (SL-7 rollout candidate).
-- Mirror: apps/api/prisma/migrations/3823_gecol_order_impact/migration.sql (byte-identical). Stacks on 0941 (preview_idle_alert); depends on 0063
-- (gecol_order_cfg, gecol_order_warnings, gecol_field_label) and 0018 (register_records, reg_label).
--
-- Additive and read-only: no table, no setting, no write path. Like 0941 the preview needs the right of the save it previews (System Admin or a
-- settings delegate for every region, checked inside with calc_require_admin), so no right is widened.
--   1. gecol_order_warnings_as(p_data, p_cfg): the warning rule of 0063 with the config passed in instead of read from the settings table.
--      gecol_order_warnings(p_data) becomes a one-line delegate on the live config, so every existing caller keeps its exact behaviour.
--   2. preview_gecol_order_warnings(p_config): the GECOL records whose warnings would change under a proposed config: how many warn now, how many
--      would warn, how many would start or stop, and up to 10 samples. Nothing is stored.

CREATE OR REPLACE FUNCTION gecol_order_warnings_as(p_data jsonb, p_cfg jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := '{"enabled": false, "chains": [], "billing_after": null}'::jsonb || coalesce(p_cfg, '{}'::jsonb);
  w jsonb := '[]'::jsonb; chain jsonb; code text; d date; prev date; prev_code text; ev text; evd date; bd date;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN RETURN w; END IF;
  FOR chain IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cfg -> 'chains') = 'array' THEN cfg -> 'chains' ELSE '[]'::jsonb END) LOOP
    prev := NULL; prev_code := NULL;
    CONTINUE WHEN jsonb_typeof(chain) <> 'array';
    FOR code IN SELECT * FROM jsonb_array_elements_text(chain) LOOP
      BEGIN d := (p_data ->> code)::date; EXCEPTION WHEN others THEN d := NULL; END;
      CONTINUE WHEN d IS NULL;                                 -- a step that does not apply (no date) is skipped
      IF prev IS NOT NULL AND d < prev THEN
        w := w || jsonb_build_array(jsonb_build_object('path', '/data/' || code, 'code', 'gecol_order', 'related_path', '/data/' || prev_code,
          'message', public.gecol_field_label(code) || ' is before ' || public.gecol_field_label(prev_code) || '.'));
      ELSE
        prev := d; prev_code := code;
      END IF;
    END LOOP;
  END LOOP;
  ev := nullif(cfg ->> 'billing_after', '');
  IF ev IS NOT NULL THEN
    BEGIN evd := (p_data ->> ev)::date; bd := (p_data ->> 'billing_conversion_date')::date; EXCEPTION WHEN others THEN evd := NULL; END;
    IF evd IS NOT NULL AND bd IS NOT NULL AND bd < evd THEN
      w := w || jsonb_build_array(jsonb_build_object('path', '/data/billing_conversion_date', 'code', 'billing_before_event', 'related_path', '/data/' || ev,
        'message', 'The billing conversion is before ' || public.gecol_field_label(ev) || ' (the contract event it follows.'));
    END IF;
  END IF;
  RETURN w;
END $$;

CREATE OR REPLACE FUNCTION gecol_order_warnings(p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'gecol_order_warnings: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.gecol_order_warnings_as(p_data, public.gecol_order_cfg());
END $$;

CREATE OR REPLACE FUNCTION preview_gecol_order_warnings(p_config jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; prop jsonb; bad text; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  -- the same shape the save takes (0063): enabled boolean, chains up to 10 arrays of 2 to 20 date-field codes, billing_after a code or null
  IF p_config IS NULL OR jsonb_typeof(p_config -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'enabled must be true or false.')));
  END IF;
  IF p_config ? 'chains' AND (jsonb_typeof(p_config -> 'chains') <> 'array' OR jsonb_array_length(p_config -> 'chains') > 10
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_config -> 'chains') c
                 WHERE jsonb_typeof(c.value) <> 'array' OR jsonb_array_length(c.value) < 2 OR jsonb_array_length(c.value) > 20
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.value) s WHERE char_length(btrim(s.value)) < 1 OR char_length(btrim(s.value)) > 60))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/chains', 'out_of_range', 'Each chain is 2 to 20 date fields; at most 10 chains.')));
  END IF;
  IF p_config ? 'billing_after' AND jsonb_typeof(p_config -> 'billing_after') NOT IN ('string', 'null') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/billing_after', 'invalid', 'billing_after is a date-field code or null.')));
  END IF;
  cur := public.gecol_order_cfg();
  prop := '{"enabled": false, "chains": [], "billing_after": null}'::jsonb || coalesce(p_config, '{}'::jsonb);
  WITH x AS (
    SELECT r.id, r.data FROM public.register_records r WHERE r.register_key = 'gecol' AND r.state <> 'voided'
  ), f AS (
    SELECT x.id, jsonb_array_length(public.gecol_order_warnings_as(x.data, cur)) AS before_n,
           jsonb_array_length(public.gecol_order_warnings_as(x.data, prop)) AS after_n
    FROM x
  )
  SELECT jsonb_build_object(
    'key', 'gecol.order_warnings',
    'current', jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false), 'chains', coalesce(cur -> 'chains', '[]'::jsonb), 'billing_after', cur ->> 'billing_after'),
    'proposed', jsonb_build_object('enabled', (prop ->> 'enabled')::boolean, 'chains', prop -> 'chains', 'billing_after', prop ->> 'billing_after'),
    'records', count(*),
    'warn_now', count(*) FILTER (WHERE before_n > 0),
    'warn_after', count(*) FILTER (WHERE after_n > 0),
    'newly_warned', count(*) FILTER (WHERE after_n > 0 AND before_n = 0),
    'cleared', count(*) FILTER (WHERE before_n > 0 AND after_n = 0),
    'samples', (SELECT coalesce(jsonb_agg(jsonb_build_object('record_id', s.id, 'label', public.reg_label(s.id), 'before', s.before_n, 'after', s.after_n) ORDER BY abs(s.after_n - s.before_n) DESC, s.id), '[]'::jsonb)
                FROM (SELECT f2.id, f2.before_n, f2.after_n FROM f f2 WHERE f2.before_n <> f2.after_n ORDER BY abs(f2.after_n - f2.before_n) DESC, f2.id LIMIT 10) s))
  INTO res FROM f;
  RETURN res;
END $$;

DO $$
BEGIN
  ALTER FUNCTION gecol_order_warnings_as(jsonb, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION gecol_order_warnings_as(jsonb, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION gecol_order_warnings_as(jsonb, jsonb) TO pmis_definer;
  ALTER FUNCTION preview_gecol_order_warnings(jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION preview_gecol_order_warnings(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION preview_gecol_order_warnings(jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION preview_gecol_order_warnings(jsonb) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('setting_impact_preview_applied', 'workflow', NULL,
        jsonb_build_object('read', 'preview_gecol_order_warnings', 'settings', jsonb_build_array('gecol.order_warnings')),
        '3823: affected-preview for the GECOL order warnings (SL-7 rollout)');
