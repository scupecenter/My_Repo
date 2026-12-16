-- 4192_link_enforce_staged: staged, reversible link enforcement (composition of the enforce carriers).
-- Mirror: db/sql/4192_link_enforce_staged.sql (kept identical).
--
-- What already exists, and what this adds (nothing here flips a switch):
--   * D60/0409/0410: the generic link check (trigger b_register_links) and the per-link enforce/same_site flags, seeded OFF.
--   * 0713 (db/sql/712): Settings > Register links edits those flags one by one, audited, with a version.
--   * The missing composition was a safe way to stage the flip: preview exactly what the enforced rule would refuse
--     BEFORE switching a link on (for candidate links too, not only already-enforced ones), refuse a per-link flip
--     over data that would break, and roll every link back OFF in one audited action.
--   * register_link_enforce_preview(register, field, same_site): per active link, rows_with_value and refused_rows
--     counted exactly as b_register_links would refuse them (non-uuid value, no current target in the declared state
--     and record type passing the 0410 data filters, or another site for a same_site link). Read only, counts only.
--     The per-caller visibility of the trigger is left out on purpose: an operator report across regions.
--   * Four links are never eligible for the generic rule (their hand-written checks are the rule, and the generic
--     check would refuse values those checks accept): optical-fiber.procurement_record_id (a version-row id, not an entity id),
--     financial_advances.advance_id (the disbursed rule belongs at submit, not entry), issues.risk_entity_id and
--     dismantle.closing_rn_id (any current not-voided target, not only approved). eligible = false for those, the
--     staged flip skips them, and the per-link guard refuses them with the reason.
--   * register_link_enforce_guard(register, field, same_site): raises validation_failed when the preview finds
--     refused rows (or the link is ineligible). The Settings save door (admin_register_link_catalogue_save) is
--     patched in place to call it only when a link is being switched to enforce, or to same_site while enforced;
--     switching OFF is never guarded, so rollback through Settings stays instant. A brand-new link has no declared
--     rule to preview yet, so the guard is a no-op for it (its rule is declared by that same save).
--   * admin_enforce_all_links(mode, reason, version): mode 'enforce' switches on only eligible active links whose
--     preview is clean (refused_rows = 0) and reports every skipped link with its reason; mode 'off' clears
--     enforce and same_site on every link (the instant rollback). Same admin, reason, version and audit as 0713.
-- OFF by default stays OFF: this migration updates no register_links row. Additive: three functions and the save
-- door patched in place; no table, column, trigger, grant widening or deletion.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.register_link_enforce_preview(p_register text DEFAULT NULL, p_field text DEFAULT NULL, p_same_site boolean DEFAULT NULL)
RETURNS TABLE (register_key text, field_code text, target_register text, enforce boolean, same_site boolean, eligible boolean, rows_with_value bigint, refused_rows bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT k.register_key, k.field_code, k.target_register, k.enforce, k.same_site,
         (k.register_key, k.field_code) NOT IN (('hlc', 'procurement_record_id'), ('financial_advances', 'advance_id'),
                                                ('issues', 'risk_entity_id'), ('dismantle', 'closing_rn_id')),
         count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> ''),
         count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> '' AND (
                            (r.data ->> k.field_code) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                            OR NOT EXISTS (SELECT 1 FROM public.register_records t
                                            WHERE t.register_key = k.target_register AND t.entity_id::text = r.data ->> k.field_code AND t.is_current
                                              AND t.state = k.target_state
                                              AND (k.target_record_type IS NULL OR t.record_type = k.target_record_type)
                                              AND public.register_link_filter_ok(t.data, k.data_in, k.data_not_like))
                            OR (coalesce(p_same_site, k.same_site) AND r.site_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records t
                                            WHERE t.register_key = k.target_register AND t.entity_id::text = r.data ->> k.field_code AND t.is_current
                                              AND t.state = k.target_state
                                              AND (k.target_record_type IS NULL OR t.record_type = k.target_record_type)
                                              AND public.register_link_filter_ok(t.data, k.data_in, k.data_not_like)
                                              AND t.site_id IS DISTINCT FROM r.site_id))))
    FROM public.register_links k
    LEFT JOIN public.register_records r ON r.register_key = k.register_key AND r.is_current AND r.state <> 'voided'
   WHERE k.is_active
     AND (p_register IS NULL OR k.register_key = p_register)
     AND (p_field IS NULL OR k.field_code = p_field)
   GROUP BY k.register_key, k.field_code, k.target_register, k.enforce, k.same_site, k.sort_order
   ORDER BY k.sort_order, k.register_key, k.field_code
$$;

CREATE OR REPLACE FUNCTION public.register_link_enforce_guard(p_register text, p_field text, p_same_site boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p record;
BEGIN
  SELECT * INTO p FROM public.register_link_enforce_preview(p_register, p_field, p_same_site);
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT p.eligible THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'ineligible',
      'Not switched on: ' || p_register || '.' || p_field || ' keeps its own hand-written check; the generic enforce rule would refuse values it accepts.')));
  END IF;
  IF p.refused_rows > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'existing_data',
      'Not switched on: ' || p.refused_rows || ' existing record(s) of ' || p_register || ' would be refused by the enforced rule in ' || p_field || '. Fix them first.')));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.admin_enforce_all_links(p_mode text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; n int; skipped jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_mode NOT IN ('off', 'enforce') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/mode', 'invalid', 'One of off, enforce.')));
  END IF;
  LOCK TABLE public.register_links IN SHARE ROW EXCLUSIVE MODE;
  before := public.register_link_catalogue();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_mode = 'enforce' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('register', p.register_key, 'field', p.field_code,
             'reason', CASE WHEN NOT p.eligible THEN 'ineligible' ELSE 'refused_rows' END, 'refused_rows', p.refused_rows)
             ORDER BY p.register_key, p.field_code), '[]'::jsonb)
      INTO skipped
      FROM public.register_link_enforce_preview() p
     WHERE NOT p.enforce AND (NOT p.eligible OR p.refused_rows > 0);
    UPDATE public.register_links k SET enforce = true, rev = rev + 1
      FROM public.register_link_enforce_preview() p
     WHERE p.register_key = k.register_key AND p.field_code = k.field_code
       AND k.is_active AND NOT k.enforce AND p.eligible AND p.refused_rows = 0;
  ELSE
    UPDATE public.register_links SET enforce = false, same_site = false, rev = rev + 1 WHERE enforce OR same_site;
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('link_enforcement_update', 'setting', 'links.enforcement',
    jsonb_build_object('links', before -> 'links'),
    jsonb_build_object('mode', p_mode, 'links_changed', n, 'skipped', skipped, 'links', public.register_link_catalogue() -> 'links'),
    btrim(p_reason));
  RETURN public.register_link_catalogue() || jsonb_build_object('mode', p_mode, 'links_changed', n, 'skipped', skipped);
END $$;

DO $$
DECLARE def text; m1 text := E'      UPDATE public.register_links SET is_active = coalesce((e ->> ''enabled'')::boolean, o.is_active)';
  m2 text := E'      INSERT INTO public.register_links (register_key, field_code, target_register, enforce';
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
  ALTER FUNCTION public.register_link_enforce_preview(text, text, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION public.register_link_enforce_guard(text, text, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION public.admin_enforce_all_links(text, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.register_link_enforce_preview(text, text, boolean),
    public.register_link_enforce_guard(text, text, boolean), public.admin_enforce_all_links(text, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.register_link_enforce_preview(text, text, boolean),
    public.register_link_enforce_guard(text, text, boolean), public.admin_enforce_all_links(text, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_enforce_all_links(text, text, integer) TO pmis_app;
  END IF;
END $$;
