-- 4081_link_enforce_guard (links review gap 5): switching a register link to Enforce (or same site) is refused while existing records break it.
-- Additive. No table, column, trigger or setting. Two new functions and the save door of Settings > Register links (admin_register_link_catalogue_save, 0713)
-- patched in place from its live text. Off by default stays off: this adds a check in front of the switch; it never switches anything on.
-- Why: Enforce checks a link value when a record is saved. Records already saved are not checked, so switching it on over bad data would make those records
-- fail on their next save. The check counts them first. A link with zero rows that break is switched on as before; one with any is refused with the counts.
-- register_link_enforce_check(register, field) reads the current, not voided records of the register: rows_with_value, orphan_rows (the value is no current
-- record of the target register) and other_site_rows (the target is in another site; counted only for a target that exists).
CREATE OR REPLACE FUNCTION public.register_link_enforce_check(p_register text, p_field text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object('register', k.register_key, 'field', k.field_code, 'target_register', k.target_register,
    'rows_with_value', count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> ''),
    'orphan_rows', count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> '' AND t.id IS NULL),
    'other_site_rows', count(*) FILTER (WHERE t.id IS NOT NULL AND r.site_id IS NOT NULL AND t.site_id IS NOT NULL AND t.site_id <> r.site_id))
  FROM public.register_links k
  LEFT JOIN public.register_records r ON r.register_key = k.register_key AND r.is_current AND r.state <> 'voided'
  LEFT JOIN LATERAL (SELECT x.id, x.site_id FROM public.register_records x
                      WHERE x.register_key = k.target_register AND x.is_current
                        AND (x.entity_id::text = r.data ->> k.field_code OR x.id::text = r.data ->> k.field_code) LIMIT 1) t ON true
  WHERE k.register_key = p_register AND k.field_code = p_field
  GROUP BY k.register_key, k.field_code, k.target_register);
END $$;

CREATE OR REPLACE FUNCTION public.register_link_enforce_guard(p_register text, p_field text, p_same_site boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb; bad bigint;
BEGIN
  c := public.register_link_enforce_check(p_register, p_field);
  IF c IS NULL THEN RETURN; END IF;
  bad := (c ->> 'orphan_rows')::bigint + CASE WHEN p_same_site THEN (c ->> 'other_site_rows')::bigint ELSE 0 END;
  IF bad > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'existing_data',
      'Not switched on: ' || (c ->> 'orphan_rows') || ' record(s) of ' || p_register || ' point at nothing' ||
      CASE WHEN p_same_site THEN ' and ' || (c ->> 'other_site_rows') || ' at another site' ELSE '' END || ' in ' || p_field || '. Fix them first.')));
  END IF;
END $$;

DO $$
DECLARE def text; m1 text := E'      UPDATE public.register_links SET is_active = coalesce((e ->> ''enabled'')::boolean, o.is_active)'; m2 text := E'      INSERT INTO public.register_links (register_key, field_code, target_register, enforce';
  g1 text := E'      IF coalesce((e ->> ''enforce'')::boolean, o.enforce) AND (NOT o.enforce OR (coalesce((e ->> ''same_site'')::boolean, o.same_site) AND NOT o.same_site)) THEN\n        PERFORM public.register_link_enforce_guard(o.register_key, o.field_code, coalesce((e ->> ''same_site'')::boolean, o.same_site));\n      END IF;\n';
  g2 text := E'      IF coalesce((e ->> ''enforce'')::boolean, false) THEN PERFORM public.register_link_enforce_guard(e ->> ''from_register'', e ->> ''field'', coalesce((e ->> ''same_site'')::boolean, false)); END IF;\n';
BEGIN
  def := pg_get_functiondef('public.admin_register_link_catalogue_save(jsonb,text,integer)'::regprocedure);
  IF position('register_link_enforce_guard' IN def) = 0 THEN
    IF position(m1 IN def) = 0 OR position(m2 IN def) = 0 THEN RAISE EXCEPTION 'admin_register_link_catalogue_save() has no update or insert statement to patch'; END IF;
    def := replace(def, m1, g1 || m1);
    def := replace(def, m2, g2 || m2);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.register_link_enforce_check(text, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.register_link_enforce_guard(text, text, boolean) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.register_link_enforce_check(text, text), public.register_link_enforce_guard(text, text, boolean) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.register_link_enforce_check(text, text), public.register_link_enforce_guard(text, text, boolean) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.register_link_enforce_check(text, text) TO pmis_app;
  END IF;
END $$;
