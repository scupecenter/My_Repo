-- 0826_create_plan: the "Create plan" door (every site that needs action, the 17:56/17:57 closed rule, the plan type of 17:58, the row's
-- engineer and company, the discipline default view of 17:47/17:48) and the wider plan columns of 17:48 (owner voice decisions 2026-11-28).
-- Mirror: db/sql/826_create_plan.sql (kept identical to apps/api/prisma/migrations/0826_create_plan/migration.sql).
--
--   Additive. A site NEEDS ACTION while it is not closed: closed = overall_status 'completed' (the system derives it from the workflow's final
--   milestone - PAC / الاستلام المبدئي - via site_status_derive/site_status_refresh of 0121/0122; cancelled sites never appear) AND no open
--   problem (a snag of the site in open / fix_uploaded / in_review, not cancelled). The rule is computed live, so a completed site reopens the
--   moment a problem exists and closes again when it closes (17:57). The daily auto rows (dp_auto_sites) are untouched: the door lists the
--   needs-action candidates, the planner picks (hide = simply not picked, per plan only, 17:45), and picked sites land as the plan's rows
--   through the existing dp_add_site. Postpone stays the existing reason/remark on the row; it never hides a site.
--   The plan type (17:58): a Lists catalogue PlanItemType (work, rectification, QC, inspection, emergency, execution; the admin edits it in
--   Settings > Lists; allow_other = true) plus daily_plan_rows.plan_type and plan_type_other (the free text of "other, write it").
--   The row extras (17:47): assignee_user_id and company_party_id on the row, optional, through the existing dp_save_row door.
--   The discipline default view (17:47/17:48): a VIEW default, never a permission - dp_needs_action reports it (CW when the caller holds
--   SITE_ENG_CW, TE for SITE_ENG_TE, everything otherwise); the dialog switches freely; sites with no scope flag show in every view; the
--   toggle lives in the existing Settings > My Work > Daily Plan (daily_plan.settings.discipline_view, 17:53).
--   The wider columns (17:48): the known-column set gains plan_type, assignee, company, overall_status and delivery_scenario; the existing
--   ColumnMenu and Settings > Daily Plan columns editor pick them up (both read dp_columns_known); no new mechanism.
SELECT set_config('app.region_ids', '*', true);

-- 1. The plan type catalogue (the admin edits the labels; the codes are fixed; "other" carries the free text).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('PlanItemType', 'Plan item type', 'نوع بند الخطة', false, 'pending', true, 'The type of a daily-plan row (0826); "other" carries plan_type_other.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT 'PlanItemType', v.code, v.en, v.ar, v.ord FROM (VALUES
  ('work', 'Work', 'عمل', 10), ('rectification', 'Rectification / fix', 'معالجة / إصلاح', 20), ('qc', 'QC', 'جودة', 30),
  ('inspection', 'Inspection', 'تفتيش', 40), ('emergency', 'Emergency', 'طارئ', 50), ('execution', 'Execution', 'تنفيذ', 60),
  ('other', 'Other (write it)', 'أخرى (تُكتب يدوياً)', 90)) AS v(code, en, ar, ord)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- 2. The new row fields (nullable; existing rows read as unset).
ALTER TABLE daily_plan_rows ADD COLUMN IF NOT EXISTS plan_type text;
ALTER TABLE daily_plan_rows ADD COLUMN IF NOT EXISTS plan_type_other text;
ALTER TABLE daily_plan_rows ADD COLUMN IF NOT EXISTS assignee_user_id uuid REFERENCES users(id);
ALTER TABLE daily_plan_rows ADD COLUMN IF NOT EXISTS company_party_id uuid REFERENCES external_parties(id);

-- 3. The Create-plan candidates of a region, with WHY each is listed and the scope views, plus the caller's discipline default.
CREATE OR REPLACE FUNCTION dp_needs_action(p_region integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cw boolean; te boolean; enabled boolean; def text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'daily plan: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.dp_require_entry(p_region);
  SELECT bool_or(r.code = 'SITE_ENG_CW'), bool_or(r.code = 'SITE_ENG_TE') INTO cw, te
  FROM public.user_role_assignments ua JOIN public.roles r ON r.id = ua.role_id
  WHERE ua.user_id = actor AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now()) AND r.code IN ('SITE_ENG_CW', 'SITE_ENG_TE');
  enabled := coalesce((public.dp_cfg() -> 'discipline_view' ->> 'enabled')::boolean, true);
  def := CASE WHEN NOT enabled OR public.app_user_is_system_admin(actor) OR coalesce(cw, false) = coalesce(te, false) THEN 'all'
              WHEN cw THEN 'cw' ELSE 'te' END;
  RETURN jsonb_build_object(
    'discipline', jsonb_build_object('enabled', enabled, 'default', def),
    'sites', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'site_id', s.id, 'site_code', s.site_code, 'site_name', s.name, 'overall_status', s.overall_status,
        'why', ARRAY_REMOVE(ARRAY[CASE WHEN s.overall_status IS DISTINCT FROM 'completed' THEN 'open_work' END,
                                  CASE WHEN prob.n > 0 THEN 'open_problem' END], NULL),
        'open_problems', prob.n,
        'cw', (s.scope_tower_erection::text = 'yes' OR s.scope_site_adaption::text = 'yes' OR s.scope_gecol_power::text = 'yes' OR s.scope_hlc_fiber::text = 'yes'),
        'te', (s.scope_te_full::text = 'yes' OR s.scope_te_ip_router_only::text = 'yes')) ORDER BY s.site_code)
      FROM public.sites s
      CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM public.snags g
                          WHERE g.site_id = s.id AND g.status IN ('open', 'fix_uploaded', 'in_review') AND g.cancelled_at IS NULL) prob
      WHERE s.is_active AND s.region_id = p_region AND s.overall_status <> 'cancelled'
        AND (s.overall_status IS DISTINCT FROM 'completed' OR prob.n > 0)), '[]'::jsonb));
END $$;

-- 4. The wider known columns (17:48): both the ColumnMenu and the Settings editor read dp_columns_known.
CREATE OR REPLACE FUNCTION dp_columns_known() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['no', 'site_code', 'site_name', 'tower_owner', 'owner_id', 'latitude', 'longitude', 'region', 'site_type', 'sow', 'contractor', 'aat_se',
               'access_valid', 'planned_work', 'actual_work', 'reason', 'remark',
               'plan_type', 'assignee', 'company', 'overall_status', 'delivery_scenario']
$$;

-- 5. dp_cfg with the discipline-view default (the stored value wins, as for every daily-plan setting).
CREATE OR REPLACE FUNCTION dp_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
           'columns', jsonb_build_object('progress', to_jsonb(public.dp_columns_default('progress')), 'tomorrow', to_jsonb(public.dp_columns_default('tomorrow'))),
           'default_region_scope', 'mine', 'auto_lock_time', NULL, 'reminder_hour', NULL, 'discipline_view', '{"enabled": true}'::jsonb, 'version', 0)
         || coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'daily_plan.settings' AND jsonb_typeof(s.value) = 'object'), '{}'::jsonb)
$$;

-- 6. One row of a plan, re-created (0149's version): the row's plan type (its list label), assignee, company and the site's status and
--    delivery scenario join the values the grid shows; everything else is unchanged.
CREATE OR REPLACE FUNCTION dp_row_json(p_region integer, p_date date, p_site uuid, p_row public.daily_plan_rows) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE auto jsonb; vals jsonb := '{}'::jsonb; k text; ov jsonb := coalesce(p_row.overrides, '{}'::jsonb); pc integer; ac integer; below boolean;
  srow public.sites%ROWTYPE;
BEGIN
  auto := public.dp_site_auto(p_site, p_date);
  IF auto IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO srow FROM public.sites WHERE id = p_site;
  FOREACH k IN ARRAY public.dp_override_keys() LOOP
    vals := vals || jsonb_build_object(k, CASE WHEN ov ? k THEN ov -> k ELSE auto -> k END);
  END LOOP;
  vals := vals || jsonb_build_object('site_code', auto -> 'site_code', 'site_name', auto -> 'site_name', 'region', auto -> 'region',
    'plan_type', (SELECT v.label_en FROM public.list_values v WHERE v.catalogue_code = 'PlanItemType' AND v.code = p_row.plan_type),
    'plan_type_other', p_row.plan_type_other,
    'assignee', (SELECT u.display_name FROM public.users u WHERE u.id = p_row.assignee_user_id),
    'company', (SELECT e.name FROM public.external_parties e WHERE e.id = p_row.company_party_id),
    'overall_status', initcap(replace(srow.overall_status::text, '_', ' ')),
    'delivery_scenario', initcap(replace(srow.delivery_scenario::text, '_', ' ')));
  pc := CASE WHEN ov ? 'planned_work' THEN public.dp_count_lines(ov ->> 'planned_work') ELSE jsonb_array_length(auto -> 'planned_items') END;
  ac := CASE WHEN ov ? 'actual_work' THEN public.dp_count_lines(ov ->> 'actual_work') ELSE jsonb_array_length(auto -> 'actual_items') END;
  below := p_date <= public.cal_today() AND ac < pc;
  RETURN jsonb_build_object(
    'row_id', p_row.id, 'region_id', p_region, 'site_id', p_site, 'site_code', auto ->> 'site_code', 'site_name', auto ->> 'site_name',
    'origin', coalesce(p_row.origin, 'auto'), 'values', vals,
    'auto', (SELECT jsonb_object_agg(x, auto -> x) FROM unnest(public.dp_override_keys()) x),
    'overridden', to_jsonb(ARRAY(SELECT x FROM unnest(public.dp_override_keys()) x WHERE ov ? x)),
    'reason', p_row.reason, 'remark', p_row.remark,
    'plan_type', p_row.plan_type, 'plan_type_other', p_row.plan_type_other,
    'assignee_user_id', p_row.assignee_user_id, 'company_party_id', p_row.company_party_id,
    'planned_items', auto -> 'planned_items', 'actual_items', auto -> 'actual_items',
    'planned_count', pc, 'actual_count', ac, 'below_target', below,
    'reason_missing', below AND btrim(coalesce(p_row.reason, '')) = '', 'frozen', false);
END $$;

-- 7. dp_save_row of 0149, re-created: the body gains plan_type (a code of the PlanItemType list, or null), plan_type_other (free text,
--    "other, write it"), assignee_user_id and company_party_id (nullable picks). Absent keys keep the stored value, like reason/remark.
CREATE OR REPLACE FUNCTION dp_save_row(p_region integer, p_date date, p_site uuid, p_body jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p public.daily_plans%ROWTYPE; existed boolean; old public.daily_plan_rows%ROWTYPE; nr public.daily_plan_rows%ROWTYPE; errs jsonb := '[]'::jsonb; k text; v jsonb;
  ov jsonb; j jsonb; visible boolean; num numeric; s public.sites%ROWTYPE; ptype text; pother text; passg uuid; pcomp uuid;
BEGIN
  existed := EXISTS (SELECT 1 FROM public.daily_plans WHERE region_id = p_region AND plan_date = p_date);
  p := public.dp_for_change(p_region, p_date, p_version);
  PERFORM public.dp_require_entry(p_region);
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  old := public.dp_stored(p.id, p_site);
  IF jsonb_typeof(p_body) = 'object' THEN PERFORM public.ent_lock_check('daily_plan_row', old.id, coalesce(p_body -> 'overrides', '{}'::jsonb) || (p_body - 'overrides')); END IF;
  visible := s.id IS NOT NULL AND s.region_id = p_region
             AND ((old.id IS NOT NULL AND NOT old.removed AND (old.origin = 'added' OR EXISTS (SELECT 1 FROM public.dp_auto_sites(p_region, p_date) a WHERE a.site_id = p_site)))
                  OR (old.id IS NULL AND EXISTS (SELECT 1 FROM public.dp_auto_sites(p_region, p_date) a WHERE a.site_id = p_site)));
  IF NOT visible THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site is not in this plan.')); END IF;

  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with overrides, reason and remark.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('overrides', 'reason', 'remark', 'plan_type', 'plan_type_other', 'assignee_user_id', 'company_party_id') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  ov := coalesce(old.overrides, '{}'::jsonb);
  IF p_body ? 'overrides' THEN
    IF jsonb_typeof(p_body -> 'overrides') <> 'object' THEN
      errs := errs || public.reg_err_item('/overrides', 'invalid', 'An object of column: text, or null to go back to the auto value.');
    ELSE
      FOR k, v IN SELECT * FROM jsonb_each(p_body -> 'overrides') LOOP
        IF NOT k = ANY (public.dp_override_keys()) THEN
          errs := errs || public.reg_err_item('/overrides/' || k, CASE WHEN k IN ('site_code', 'region', 'site_name') THEN 'read_only' ELSE 'unknown_key' END,
                                              'This column cannot be changed by hand.');
        ELSIF jsonb_typeof(v) = 'null' THEN
          ov := ov - k;
        ELSIF jsonb_typeof(v) <> 'string' OR char_length(v #>> '{}') > (CASE WHEN k IN ('planned_work', 'actual_work') THEN 2000 ELSE 300 END) THEN
          errs := errs || public.reg_err_item('/overrides/' || k, 'invalid', 'Text of at most ' || (CASE WHEN k IN ('planned_work', 'actual_work') THEN 2000 ELSE 300 END) || ' characters.');
        ELSE
          IF k IN ('latitude', 'longitude') AND btrim(v #>> '{}') <> '' THEN
            BEGIN
              num := btrim(v #>> '{}')::numeric;
            EXCEPTION WHEN others THEN num := NULL;
            END;
            IF num IS NULL OR (k = 'latitude' AND (num < -90 OR num > 90)) OR (k = 'longitude' AND (num < -180 OR num > 180)) THEN
              errs := errs || public.reg_err_item('/overrides/' || k, 'invalid', CASE WHEN k = 'latitude' THEN 'A latitude from -90 to 90.' ELSE 'A longitude from -180 to 180.' END);
              CONTINUE;
            END IF;
          END IF;
          ov := ov || jsonb_build_object(k, btrim(v #>> '{}'));
        END IF;
      END LOOP;
    END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['reason', 'remark'] LOOP
    IF p_body ? k AND jsonb_typeof(p_body -> k) NOT IN ('string', 'null') THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'Text, or null.');
    ELSIF p_body ? k AND char_length(coalesce(p_body ->> k, '')) > 1000 THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'At most 1000 characters.');
    END IF;
  END LOOP;
  -- the plan type and the row's engineer and company (0826)
  ptype := CASE WHEN p_body ? 'plan_type' THEN nullif(btrim(coalesce(p_body ->> 'plan_type', '')), '') ELSE old.plan_type END;
  pother := CASE WHEN p_body ? 'plan_type_other' THEN nullif(btrim(coalesce(p_body ->> 'plan_type_other', '')), '') ELSE old.plan_type_other END;
  IF p_body ? 'plan_type' AND ptype IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.list_values v WHERE v.catalogue_code = 'PlanItemType' AND v.code = ptype AND v.is_active) THEN
    errs := errs || public.reg_err_item('/plan_type', 'not_in_list', 'A type from the plan-item-type list (work, rectification, QC, inspection, emergency, execution, other).');
  END IF;
  IF pother IS NOT NULL AND char_length(pother) > 300 THEN errs := errs || public.reg_err_item('/plan_type_other', 'invalid', 'At most 300 characters.'); END IF;
  IF p_body ? 'assignee_user_id' THEN
    IF jsonb_typeof(p_body -> 'assignee_user_id') = 'null' OR btrim(coalesce(p_body ->> 'assignee_user_id', '')) = '' THEN passg := NULL;
    ELSE
      BEGIN passg := (p_body ->> 'assignee_user_id')::uuid; EXCEPTION WHEN others THEN passg := NULL;
        errs := errs || public.reg_err_item('/assignee_user_id', 'invalid', 'The id of an active user, or null.'); END;
      IF passg IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = passg AND u.deleted_at IS NULL AND u.status = 'active') THEN
        errs := errs || public.reg_err_item('/assignee_user_id', 'not_found', 'Pick an active user.'); END IF;
    END IF;
  ELSE passg := old.assignee_user_id; END IF;
  IF p_body ? 'company_party_id' THEN
    IF jsonb_typeof(p_body -> 'company_party_id') = 'null' OR btrim(coalesce(p_body ->> 'company_party_id', '')) = '' THEN pcomp := NULL;
    ELSE
      BEGIN pcomp := (p_body ->> 'company_party_id')::uuid; EXCEPTION WHEN others THEN pcomp := NULL;
        errs := errs || public.reg_err_item('/company_party_id', 'invalid', 'The id of an external party, or null.'); END;
      IF pcomp IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.external_parties e WHERE e.id = pcomp AND e.is_active) THEN
        errs := errs || public.reg_err_item('/company_party_id', 'not_found', 'Pick an active external party.'); END IF;
    END IF;
  ELSE pcomp := old.company_party_id; END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  INSERT INTO public.daily_plan_rows (plan_id, region_id, site_id, origin, overrides, reason, remark, plan_type, plan_type_other, assignee_user_id, company_party_id, updated_by, updated_at)
  VALUES (p.id, p_region, p_site, coalesce(old.origin, 'auto'), ov,
          CASE WHEN p_body ? 'reason' THEN nullif(btrim(p_body ->> 'reason'), '') ELSE old.reason END,
          CASE WHEN p_body ? 'remark' THEN nullif(btrim(p_body ->> 'remark'), '') ELSE old.remark END,
          ptype, pother, passg, pcomp, public.app_actor(), clock_timestamp())
  ON CONFLICT (plan_id, site_id) DO UPDATE SET overrides = EXCLUDED.overrides, reason = EXCLUDED.reason, remark = EXCLUDED.remark,
    plan_type = EXCLUDED.plan_type, plan_type_other = EXCLUDED.plan_type_other, assignee_user_id = EXCLUDED.assignee_user_id, company_party_id = EXCLUDED.company_party_id,
    updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
  RETURNING * INTO nr;
  -- a row below target needs its reason (owner decision W7 4)
  j := public.dp_row_json(p_region, p_date, p_site, nr);
  IF (j ->> 'reason_missing')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Actual Work is below Planned Work: give the reason.',
      'errors', public.reg_err_item('/reason', 'required', 'Reason (if not reach target) is required when Actual Work is below Planned Work.')));
  END IF;
  PERFORM public.dp_touch(p.id, existed);
  PERFORM public.log_audit_write('daily_plan.row_changed', 'daily_plan', p.id::text, public.dp_audit_row(old), public.dp_audit_row(nr) || jsonb_build_object('plan_date', p_date),
    NULL, p_site, p_region);
  RETURN public.daily_plan_json(p_date, ARRAY[p_region]);
END $$;

-- 8. The audit snapshot of a row gains the new fields.
CREATE OR REPLACE FUNCTION dp_audit_row(p public.daily_plan_rows) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN p.id IS NULL THEN NULL
         ELSE jsonb_build_object('origin', p.origin, 'removed', p.removed, 'overrides', p.overrides, 'reason', p.reason, 'remark', p.remark,
                                 'plan_type', p.plan_type, 'plan_type_other', p.plan_type_other,
                                 'assignee_user_id', p.assignee_user_id, 'company_party_id', p.company_party_id) END
$$;

-- 9. admin_set_daily_plan_settings of 0149, re-created: the closed body gains discipline_view ({enabled: boolean}) - the discipline default
--    view toggle of Settings > My Work > Daily Plan (17:53: an existing section, no new tab).
CREATE OR REPLACE FUNCTION admin_set_daily_plan_settings(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cur jsonb; errs jsonb := '[]'::jsonb; k text; tab text; arr jsonb; x jsonb; seen text[]; nv jsonb; res jsonb; tm text; n numeric;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('daily_plan.settings', '{"version": 0}'::jsonb, 'W7 (migration 0149): Settings > My Work > Daily Plan (columns, default region scope, automatic lock, reminder).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'daily_plan.settings' FOR UPDATE;
  cur := public.dp_cfg();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with columns, default_region_scope, auto_lock_time, reminder_hour and discipline_view.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('columns', 'default_region_scope', 'auto_lock_time', 'reminder_hour', 'discipline_view') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  -- columns: both tabs, each a list of known columns without repeats that holds the Site ID
  IF jsonb_typeof(p_body -> 'columns') IS DISTINCT FROM 'object' THEN
    errs := errs || public.reg_err_item('/columns', 'required', 'The columns of the Progress and Tomorrow tabs are required.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_body -> 'columns') LOOP
      IF k NOT IN ('progress', 'tomorrow') THEN errs := errs || public.reg_err_item('/columns/' || k, 'unknown_key', 'Unknown tab.'); END IF;
    END LOOP;
    FOREACH tab IN ARRAY ARRAY['progress', 'tomorrow'] LOOP
      arr := p_body -> 'columns' -> tab;
      IF jsonb_typeof(arr) IS DISTINCT FROM 'array' OR jsonb_array_length(arr) = 0 THEN
        errs := errs || public.reg_err_item('/columns/' || tab, 'required', 'A list of at least one column.');
        CONTINUE;
      END IF;
      seen := ARRAY[]::text[];
      FOR x IN SELECT e FROM jsonb_array_elements(arr) e LOOP
        IF jsonb_typeof(x) <> 'string' OR NOT (x #>> '{}') = ANY (public.dp_columns_known()) THEN
          errs := errs || public.reg_err_item('/columns/' || tab, 'unknown_column', 'Unknown column ' || left(x::text, 60) || '.');
        ELSIF (x #>> '{}') = ANY (seen) THEN
          errs := errs || public.reg_err_item('/columns/' || tab, 'duplicate', 'The column ' || (x #>> '{}') || ' is listed twice.');
        ELSE
          seen := seen || (x #>> '{}');
        END IF;
      END LOOP;
      IF NOT 'site_code' = ANY (seen) THEN errs := errs || public.reg_err_item('/columns/' || tab, 'site_code_required', 'The Site ID column is always shown.'); END IF;
    END LOOP;
  END IF;
  IF jsonb_typeof(p_body -> 'default_region_scope') IS DISTINCT FROM 'string' OR (p_body ->> 'default_region_scope') NOT IN ('mine', 'all') THEN
    errs := errs || public.reg_err_item('/default_region_scope', 'invalid', 'mine (the regions where you hold the Daily Plan) or all (every region you can see).');
  END IF;
  IF NOT (p_body ? 'auto_lock_time') THEN
    errs := errs || public.reg_err_item('/auto_lock_time', 'required', 'A time HH:MM, or null for no automatic lock.');
  ELSIF jsonb_typeof(p_body -> 'auto_lock_time') <> 'null' THEN
    tm := p_body ->> 'auto_lock_time';
    IF jsonb_typeof(p_body -> 'auto_lock_time') <> 'string' OR tm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
      errs := errs || public.reg_err_item('/auto_lock_time', 'invalid', 'A time HH:MM (00:00 to 23:59), or null.');
    END IF;
  END IF;
  IF NOT (p_body ? 'reminder_hour') THEN
    errs := errs || public.reg_err_item('/reminder_hour', 'required', 'An hour from 0 to 23, or null for no reminder.');
  ELSIF jsonb_typeof(p_body -> 'reminder_hour') <> 'null' THEN
    IF jsonb_typeof(p_body -> 'reminder_hour') <> 'number' OR (p_body ->> 'reminder_hour')::numeric <> trunc((p_body ->> 'reminder_hour')::numeric) THEN
      errs := errs || public.reg_err_item('/reminder_hour', 'invalid', 'A whole hour.');
    ELSE
      n := (p_body ->> 'reminder_hour')::numeric;
      IF n < 0 OR n > 23 THEN errs := errs || public.reg_err_item('/reminder_hour', 'out_of_range', 'From 0 to 23.'); END IF;
    END IF;
  END IF;
  -- the discipline default view (0826): a view default, never a permission
  IF jsonb_typeof(p_body -> 'discipline_view') IS DISTINCT FROM 'object' OR jsonb_typeof(p_body -> 'discipline_view' -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/discipline_view', 'invalid', 'An object {enabled: true|false}: the CW/TE default view of the Create-plan dialog.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  nv := jsonb_build_object('columns', jsonb_build_object('progress', p_body -> 'columns' -> 'progress', 'tomorrow', p_body -> 'columns' -> 'tomorrow'),
                           'default_region_scope', p_body -> 'default_region_scope', 'auto_lock_time', p_body -> 'auto_lock_time',
                           'reminder_hour', p_body -> 'reminder_hour', 'discipline_view', jsonb_build_object('enabled', (p_body -> 'discipline_view' ->> 'enabled')::boolean),
                           'version', (cur ->> 'version')::integer + 1);
  UPDATE public.settings SET value = nv, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'daily_plan.settings';
  res := public.dp_settings_json();
  PERFORM public.log_audit_write('daily_plan_settings_update', 'setting', 'daily_plan.settings', cur - 'version', nv - 'version', btrim(p_reason));
  RETURN res;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('create_plan_applied', 'workflow', NULL,
        jsonb_build_object('door', 'dp_needs_action()', 'closed_rule', 'overall_status completed (final workflow milestone) + no open snags, computed live',
          'catalogue', 'PlanItemType', 'row_fields', 'plan_type, plan_type_other, assignee_user_id, company_party_id',
          'columns', 'plan_type, assignee, company, overall_status, delivery_scenario', 'setting', 'daily_plan.settings.discipline_view'),
        'Create plan: every site that needs action, the plan type, the row extras and the discipline default view (migration 0826, contract 0.15.805).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dp_needs_action(integer)', 'dp_columns_known()', 'dp_cfg()', 'dp_row_json(integer,date,uuid,daily_plan_rows)',
                           'dp_save_row(integer,date,uuid,jsonb,integer)', 'dp_audit_row(daily_plan_rows)', 'admin_set_daily_plan_settings(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
