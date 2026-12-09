-- 9135_advanced_ops_privilege_doors (P-M10, P-L13): tightens the doors of 9120. Additive: CREATE OR REPLACE of existing functions, one new helper function, one trigger. No table, no policy, no
--   grant to pmis_app, no permission key. Nothing is widened; every change refuses more.
--   1. vendor_scorecards_json needs the existing Contractors view right (wf_actor_regions('contractors','view') not empty), the way the company score does.
--   2. Quorum policy and vendor SLA rule changes are for a System Admin, or an admin whose settings (or contractors) edit right covers every region. A region-limited delegate is refused.
--   3. Incident investigation save, CAPA save and close check the region of the incident record: a System Admin, or an admin whose incidents (or settings) edit right covers that region.
--   4. A CAPA action of a closed investigation cannot be added or changed (also not by naming an action id of another investigation): a trigger on incident_capa_actions plus a check in the door.
-- Mirror: db/sql/9135_advanced_ops_privilege_doors.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION advanced_ops_global_admin(p_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor_is_system_admin()
      OR (public.app_actor_is_admin(p_module, 'edit') AND public.app_actor_region_filter(p_module, 'edit') IS NULL)
$$;

CREATE OR REPLACE FUNCTION advanced_ops_incident_region_ok(p_region integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor_is_system_admin()
      OR (p_region IS NOT NULL AND (public.app_actor_is_admin('incidents', 'edit', ARRAY[p_region])
                                    OR public.app_actor_is_admin('settings', 'edit', ARRAY[p_region])))
      OR (p_region IS NULL AND (public.app_actor_region_filter('incidents', 'edit') IS NULL
                                OR public.app_actor_region_filter('settings', 'edit') IS NULL))
$$;

CREATE OR REPLACE FUNCTION approval_quorum_policy_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.approval_quorum_policies%ROWTYPE; v_id uuid := nullif(p_body ->> 'id', '')::uuid;
BEGIN
  PERFORM public.advanced_ops_require('approval_quorum');
  IF NOT public.advanced_ops_global_admin('settings') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(array_length(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_body -> 'eligible_user_ids', '[]'::jsonb))), 1), 0) = 0 THEN
    RAISE EXCEPTION 'eligible_user_ids must name the voters' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.approval_quorum_policies AS p
    (id, area, register_key, branch_key, parallel_group, name_en, name_ar, quorum_n, quorum_m, reject_n,
     value_field, value_min, value_max, currency, eligible_user_ids, is_active, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), p_body ->> 'area', nullif(p_body ->> 'register_key', ''),
    coalesce(nullif(p_body ->> 'branch_key', ''), 'main'), nullif(p_body ->> 'parallel_group', ''),
    p_body ->> 'name_en', p_body ->> 'name_ar', (p_body ->> 'quorum_n')::int, (p_body ->> 'quorum_m')::int,
    coalesce((p_body ->> 'reject_n')::int, 1), nullif(p_body ->> 'value_field', ''),
    (p_body ->> 'value_min')::numeric, (p_body ->> 'value_max')::numeric, nullif(p_body ->> 'currency', ''),
    ARRAY(SELECT (jsonb_array_elements_text(p_body -> 'eligible_user_ids'))::uuid),
    coalesce((p_body ->> 'is_active')::boolean, true), public.app_actor())
  ON CONFLICT (id) DO UPDATE SET area = EXCLUDED.area, register_key = EXCLUDED.register_key,
    branch_key = EXCLUDED.branch_key, parallel_group = EXCLUDED.parallel_group, name_en = EXCLUDED.name_en,
    name_ar = EXCLUDED.name_ar, quorum_n = EXCLUDED.quorum_n, quorum_m = EXCLUDED.quorum_m,
    reject_n = EXCLUDED.reject_n, value_field = EXCLUDED.value_field, value_min = EXCLUDED.value_min,
    value_max = EXCLUDED.value_max, currency = EXCLUDED.currency,
    eligible_user_ids = EXCLUDED.eligible_user_ids, is_active = EXCLUDED.is_active
  RETURNING p.* INTO r;
  PERFORM public.log_audit_write('approval_quorum_policy_save', 'approval_quorum_policy', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION vendor_sla_rule_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.vendor_sla_rules%ROWTYPE; v_id uuid := nullif(p_body ->> 'id', '')::uuid;
BEGIN
  PERFORM public.advanced_ops_require('vendor_sla');
  IF NOT (public.advanced_ops_global_admin('contractors') OR public.advanced_ops_global_admin('settings')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.vendor_sla_rules AS x
    (id, party_id, metric, name_en, name_ar, target_value, penalty_per_unit, cap_amount, currency,
     period_type, is_active, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), nullif(p_body ->> 'party_id', '')::uuid, p_body ->> 'metric',
    p_body ->> 'name_en', p_body ->> 'name_ar', coalesce((p_body ->> 'target_value')::numeric, 0),
    coalesce((p_body ->> 'penalty_per_unit')::numeric, 0), (p_body ->> 'cap_amount')::numeric,
    coalesce(nullif(p_body ->> 'currency', ''), 'LYD'),
    coalesce(nullif(p_body ->> 'period_type', ''), 'monthly'),
    coalesce((p_body ->> 'is_active')::boolean, true), public.app_actor())
  ON CONFLICT (id) DO UPDATE SET party_id = EXCLUDED.party_id, metric = EXCLUDED.metric,
    name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, target_value = EXCLUDED.target_value,
    penalty_per_unit = EXCLUDED.penalty_per_unit, cap_amount = EXCLUDED.cap_amount,
    currency = EXCLUDED.currency, period_type = EXCLUDED.period_type, is_active = EXCLUDED.is_active
  RETURNING x.* INTO r;
  PERFORM public.log_audit_write('vendor_sla_rule_save', 'vendor_sla_rule', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION vendor_scorecards_json(p_party uuid DEFAULT NULL, p_period date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('contractors', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN
    RAISE EXCEPTION 'contractors view required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.period_start DESC)
    FROM public.vendor_scorecards s
   WHERE (p_party IS NULL OR s.party_id = p_party)
     AND (p_period IS NULL OR s.period_start = p_period)), '[]'::jsonb),
    'deductions', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.period_start DESC)
    FROM public.vendor_sla_deductions d
   WHERE (p_party IS NULL OR d.party_id = p_party)
     AND (p_period IS NULL OR d.period_start = p_period)), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION incident_investigation_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec record; r record;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('incidents', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.register_records
   WHERE entity_id = (p_body ->> 'incident_entity_id')::uuid AND register_key = 'incidents'
   ORDER BY version_no DESC LIMIT 1;
  IF rec.id IS NULL THEN RAISE EXCEPTION 'incident record not found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT public.advanced_ops_incident_region_ok(rec.region_id) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.incident_investigations AS x
    (incident_entity_id, site_id, region_id, method, status, lead_id, root_cause_category, root_cause,
     contributing_factors, timeline, due_date, created_by)
  VALUES (rec.entity_id, rec.site_id, rec.region_id,
    coalesce(nullif(p_body ->> 'method', ''), 'five_whys'),
    coalesce(nullif(p_body ->> 'status', ''), 'investigating'),
    nullif(p_body ->> 'lead_id', '')::uuid, nullif(p_body ->> 'root_cause_category', ''),
    nullif(p_body ->> 'root_cause', ''), coalesce(p_body -> 'contributing_factors', '[]'::jsonb),
    coalesce(p_body -> 'timeline', '[]'::jsonb), (p_body ->> 'due_date')::date, public.app_actor())
  ON CONFLICT (incident_entity_id) DO UPDATE SET method = EXCLUDED.method,
    status = CASE WHEN x.status = 'closed' THEN x.status ELSE EXCLUDED.status END,
    lead_id = EXCLUDED.lead_id, root_cause_category = EXCLUDED.root_cause_category,
    root_cause = EXCLUDED.root_cause, contributing_factors = EXCLUDED.contributing_factors,
    timeline = EXCLUDED.timeline, due_date = EXCLUDED.due_date
  RETURNING x.* INTO r;
  PERFORM public.log_audit_write('incident_investigation_save', 'incident_investigation', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION incident_capa_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inv record; r record; v_id uuid := nullif(p_body ->> 'id', '')::uuid;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('incidents', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO inv FROM public.incident_investigations
   WHERE id = (p_body ->> 'investigation_id')::uuid;
  IF inv.id IS NULL THEN RAISE EXCEPTION 'investigation not found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT public.advanced_ops_incident_region_ok(inv.region_id) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF inv.status = 'closed' THEN
    RAISE EXCEPTION 'investigation is closed' USING ERRCODE = 'check_violation'; END IF;
  IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.incident_capa_actions c WHERE c.id = v_id AND c.investigation_id <> inv.id) THEN
    RAISE EXCEPTION 'the action belongs to another investigation' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.incident_capa_actions AS x
    (id, investigation_id, kind, action_en, action_ar, owner_id, due_date, status,
     effectiveness_check, verified_by, verified_at, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), inv.id, p_body ->> 'kind', p_body ->> 'action_en',
    nullif(p_body ->> 'action_ar', ''), nullif(p_body ->> 'owner_id', '')::uuid,
    (p_body ->> 'due_date')::date, coalesce(nullif(p_body ->> 'status', ''), 'open'),
    nullif(p_body ->> 'effectiveness_check', ''),
    CASE WHEN p_body ->> 'status' = 'verified' THEN public.app_actor() END,
    CASE WHEN p_body ->> 'status' = 'verified' THEN clock_timestamp() END, public.app_actor())
  ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, action_en = EXCLUDED.action_en,
    action_ar = EXCLUDED.action_ar, owner_id = EXCLUDED.owner_id, due_date = EXCLUDED.due_date,
    status = EXCLUDED.status, effectiveness_check = EXCLUDED.effectiveness_check,
    verified_by = EXCLUDED.verified_by, verified_at = EXCLUDED.verified_at
  RETURNING x.* INTO r;
  UPDATE public.incident_investigations SET status = 'capa_pending'
   WHERE id = inv.id AND status IN ('open', 'investigating');
  PERFORM public.log_audit_write('incident_capa_save', 'incident_capa_action', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION incident_investigation_close(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inv record; open_n int; unverified int; total_n int; require_ver boolean;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('incidents', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO inv FROM public.incident_investigations
   WHERE id = (p_body ->> 'investigation_id')::uuid FOR UPDATE;
  IF inv.id IS NULL THEN RAISE EXCEPTION 'investigation not found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT public.advanced_ops_incident_region_ok(inv.region_id) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF inv.status = 'closed' THEN
    RAISE EXCEPTION 'investigation is already closed' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(btrim(coalesce(inv.root_cause, ''))) < 3 THEN
    RAISE EXCEPTION 'root cause is required before closure' USING ERRCODE = 'check_violation'; END IF;
  SELECT count(*) FILTER (WHERE status IN ('open', 'in_progress')),
         count(*) FILTER (WHERE status = 'done'), count(*) FILTER (WHERE status <> 'cancelled')
    INTO open_n, unverified, total_n FROM public.incident_capa_actions WHERE investigation_id = inv.id;
  require_ver := coalesce((public.advanced_ops_cfg() -> 'incident_investigation'
    ->> 'require_capa_verification')::boolean, true);
  IF open_n > 0 OR (require_ver AND (unverified > 0 OR total_n = 0)) THEN
    RAISE EXCEPTION 'CAPA actions are not finished and verified' USING ERRCODE = 'check_violation'; END IF;
  IF inv.lead_id IS NOT NULL AND inv.lead_id = public.app_actor()
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'the investigation lead cannot verify their own closure'
      USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.incident_investigations SET status = 'closed', closed_at = clock_timestamp(),
    closed_by = public.app_actor(), closure_verified_by = public.app_actor()
   WHERE id = inv.id RETURNING * INTO inv;
  PERFORM public.log_audit_write('incident_investigation_close', 'incident_investigation', inv.id::text,
    NULL, to_jsonb(inv), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(inv);
END $$;

CREATE OR REPLACE FUNCTION incident_capa_closed_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.incident_investigations i WHERE i.id = NEW.investigation_id AND i.status = 'closed') THEN
    RAISE EXCEPTION 'investigation is closed' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS incident_capa_closed_guard ON incident_capa_actions;
CREATE TRIGGER incident_capa_closed_guard BEFORE INSERT OR UPDATE ON incident_capa_actions
  FOR EACH ROW EXECUTE FUNCTION incident_capa_closed_guard();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['advanced_ops_global_admin(text)', 'advanced_ops_incident_region_ok(integer)', 'incident_capa_closed_guard()',
    'approval_quorum_policy_save(jsonb)', 'vendor_sla_rule_save(jsonb)', 'vendor_scorecards_json(uuid,date)',
    'incident_investigation_save(jsonb)', 'incident_capa_save(jsonb)', 'incident_investigation_close(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
