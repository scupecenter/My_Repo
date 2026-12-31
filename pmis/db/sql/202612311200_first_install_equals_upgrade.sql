-- 202612311200 (CORE-03, ARC-05): a first install and an upgrade end in the same schema.
--
-- Migration folders run in byte order on an empty database but in shipping order on an installed one, so on a new
-- server some older files ran after the files that correct them and put an older function back (licence and backup
-- steps of the Day-0 wizard, automation flow rules, QR for assets, weather limits), and some links, checks, policies
-- and registry schemas were never added. An upgraded server in turn missed the project isolation of agile_releases
-- and the right of the application role to call eight doors it uses.
-- Every statement states the final object, so it changes nothing where that object is already in place.


-- 1. Functions: the body an upgraded server has.
CREATE OR REPLACE FUNCTION public.weather_due_json_arc19_core(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  -- grant-gate: called only by weather_due_json(), which checks the caller first
DECLARE c jsonb := public.weather_config_json(); r jsonb;
BEGIN
  IF public.external_suspended_now() OR NOT (c ->> 'enabled')::boolean THEN RETURN jsonb_build_object('config', c, 'sites', '[]'::jsonb); END IF;
  DELETE FROM public.site_weather w WHERE NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = w.site_id);
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO r FROM (
    SELECT jsonb_build_object('site_id', s.id, 'latitude', s.latitude::float8, 'longitude', s.longitude::float8) AS x
      FROM public.sites s LEFT JOIN public.site_weather w ON w.site_id = s.id
     WHERE s.is_active AND s.overall_status IN ('not_started', 'in_progress', 'on_hold')
       AND s.latitude BETWEEN -90 AND 90 AND s.longitude BETWEEN -180 AND 180
       AND (w.site_id IS NULL OR w.provider <> c ->> 'provider' OR w.fetched_at < now() - make_interval(mins => (c ->> 'refresh_minutes')::int)
            OR w.latitude <> round(s.latitude::numeric, 6) OR w.longitude <> round(s.longitude::numeric, 6)
            OR jsonb_array_length(w.forecast) < (c ->> 'days')::int)
     ORDER BY w.fetched_at NULLS FIRST LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) q;
  RETURN jsonb_build_object('config', c, 'sites', r);
END
$function$;
CREATE OR REPLACE FUNCTION public.weather_due_json(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ BEGIN PERFORM public.arc19_caller_check('weather_due_json'); RETURN public.weather_due_json_arc19_core(p_limit); END $function$;
CREATE OR REPLACE FUNCTION public.admin_automation_flow_save(p_rule jsonb, p_reason text, p_id uuid DEFAULT NULL::uuid, p_version integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
        BEGIN
          -- 999610 legacy delegate: one save door, task actions included.
          RETURN public.admin_automation_flow_save_v2(p_rule, p_reason, p_id, p_version);
        END $function$;
CREATE OR REPLACE FUNCTION public.automation_flow_action_errs(p_actions jsonb, p_trigger jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  -- door rule (9998, tighten only): guard first, original statement after.
  SELECT public.definer_door_guard('signed', 'automation_flow_action_errs');
  SELECT public.automation_core_action_errs(p_actions, p_trigger)
$function$;
CREATE OR REPLACE FUNCTION public.day0_complete(p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE cfg jsonb := public.day0_blueprint_cfg('client.day0_wizard'); missing text[];
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The Day-0 wizard is turned off in Client Setup settings.'));
  END IF;
  SELECT array_agg(step ORDER BY step) INTO missing FROM (
    SELECT s.step FROM public.installation_setup_steps s
    WHERE (s.step IN ('domain','branding','identity','mfa','license','backup') AND s.status <> 'done')
       OR (s.step = 'positions' AND s.status <> 'done' AND coalesce((cfg ->> 'require_positions')::boolean, true))
       OR (s.step = 'connectors' AND s.status <> 'done' AND coalesce((cfg ->> 'require_connectors')::boolean, false))
       OR (s.step = 'initial_data' AND s.status <> 'done' AND coalesce((cfg ->> 'require_initial_data')::boolean, false))
    UNION
    SELECT 'license' WHERE (public.day0_step_verify('license') ->> 'state') <> 'verified'
    UNION
    SELECT 'backup' WHERE (public.day0_step_verify('backup') ->> 'state') <> 'verified'
  ) u;
  IF missing IS NOT NULL AND array_length(missing, 1) > 0 THEN
    PERFORM public.wf_err('validation',
      jsonb_build_object('detail', 'Required Day-0 steps are not done or not verified yet.', 'missing', missing));
  END IF;
  INSERT INTO public.installation_setup_steps (step, status, updated_by)
  VALUES ('activation', 'done', public.app_actor())
  ON CONFLICT (step) DO UPDATE SET status = 'done', updated_at = clock_timestamp(),
    updated_by = EXCLUDED.updated_by;
  UPDATE public.installation SET setup_completed_at = clock_timestamp(),
    updated_at = clock_timestamp() WHERE id = 1;
  PERFORM public.log_audit_write('day0_complete', 'installation', '1', NULL,
    jsonb_build_object('completed_at',
      (SELECT setup_completed_at FROM public.installation WHERE id = 1)), btrim(p_reason));
  RETURN public.day0_wizard_status();
END $function$;
CREATE OR REPLACE FUNCTION public.day0_step_verify(p_step text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE n bigint; m bigint; ok boolean; gate jsonb; last_ok timestamptz; last_drill timestamptz;
BEGIN
  IF p_step = 'license' THEN
    gate := public.license_gate_check('seat', NULL);
    RETURN jsonb_build_object(
      'state', CASE WHEN coalesce((gate ->> 'allowed')::boolean, false)
                      AND coalesce(gate ->> 'reason', '') NOT IN ('signed_license_required', 'evaluation_expired')
                    THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE gate ->> 'reason'
        WHEN 'evaluation' THEN 'Evaluation accepted until ' || coalesce(gate ->> 'evaluation_ends_at', '') || '.'
        WHEN 'requirement_off' THEN 'Licence requirement is turned off.'
        WHEN 'evaluation_expired' THEN 'Evaluation expired; import a vendor-signed licence.'
        WHEN 'signed_license_required' THEN 'Licence undecided: import a licence, start the evaluation, or turn the requirement off.'
        ELSE 'Licence gate: ' || coalesce(gate ->> 'reason', 'allowed') || '.' END,
      'link', '/admin/settings/data/sales', 'gate', gate);
  ELSIF p_step = 'backup' THEN
    SELECT max(finished_at) INTO last_ok FROM public.installation_backups WHERE status = 'ok';
    SELECT max(finished_at) INTO last_drill FROM public.installation_restores
     WHERE kind = 'drill' AND status = 'ok';
    RETURN jsonb_build_object(
      'state', CASE WHEN last_ok IS NOT NULL AND last_drill IS NOT NULL THEN 'verified' ELSE 'not_verified' END,
      'detail', 'Last successful backup: ' || coalesce(last_ok::text, 'none')
        || '; last successful restore drill: ' || coalesce(last_drill::text, 'none') || '.',
      'link', '/admin/settings/client-setup/checklist');
  ELSIF p_step = 'mfa' THEN
    SELECT count(*) INTO n FROM public.users u WHERE u.deleted_at IS NULL AND u.status::text = 'active';
    SELECT count(*) INTO m FROM public.user_totp WHERE enrolled_at IS NOT NULL;
    RETURN jsonb_build_object(
      'state', CASE WHEN m > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', m || ' users with a verified MFA factor, ' || n || ' active users.',
      'link', '/admin/settings/security');
  ELSIF p_step = 'identity' THEN
    SELECT count(*) INTO n FROM public.saml_idps;
    RETURN jsonb_build_object(
      'state', CASE WHEN n > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' SAML identity providers configured; local sign-in stays available.',
      'link', '/admin/settings/identity');
  ELSIF p_step = 'domain' THEN
    SELECT EXISTS (SELECT 1 FROM public.settings
      WHERE key IN ('client.domain','system.public_url','ui.identity')
        AND value::text ~ 'https://') INTO ok;
    RETURN jsonb_build_object(
      'state', CASE WHEN coalesce(ok, false) THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN coalesce(ok, false) THEN 'A public https address is declared.'
                     ELSE 'No public https address is declared in settings yet.' END,
      'link', '/admin/settings/client-setup/checklist');
  ELSIF p_step = 'branding' THEN
    SELECT coalesce((value ->> 'enabled')::boolean, false)
           AND char_length(btrim(coalesce(value ->> 'client_name', ''))) >= 2 INTO ok
    FROM public.settings WHERE key = 'client.branding';
    RETURN jsonb_build_object('state', CASE WHEN coalesce(ok, false) THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN coalesce(ok, false) THEN 'Client identity (white-label) is set and on.'
                     ELSE 'Client identity is not set yet; the built-in identity shows until it is.' END);
  ELSIF p_step = 'positions' THEN
    SELECT count(*) INTO n FROM public.roles WHERE is_active;
    SELECT count(*) INTO m FROM public.permission_profiles;
    RETURN jsonb_build_object('state', CASE WHEN n > 0 AND m > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' active positions, ' || m || ' permission profiles, '
        || (SELECT count(*) FROM public.user_role_assignments WHERE valid_to IS NULL OR valid_to > now())
        || ' open assignments.');
  ELSIF p_step = 'connectors' THEN
    SELECT count(*) INTO n FROM public.intfw_connections WHERE enabled;
    SELECT count(*) INTO m FROM public.intfw_connections WHERE last_test_status = 'ok';
    RETURN jsonb_build_object('state', CASE WHEN n > 0 AND m > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' enabled connections, ' || m || ' with a passing connection test, '
        || (SELECT count(*) FROM public.intfw_connections) || ' configured in total.');
  ELSIF p_step = 'initial_data' THEN
    SELECT count(*) INTO n FROM public.client_import_runs WHERE status = 'applied';
    SELECT count(*) INTO m FROM public.commercial_checklist_items WHERE status = 'done';
    RETURN jsonb_build_object('state', CASE WHEN n > 0 OR m > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' applied initial-data import runs, ' || m || ' checklist steps done.');
  ELSIF p_step = 'activation' THEN
    SELECT setup_completed_at IS NOT NULL INTO ok FROM public.installation WHERE id = 1;
    RETURN jsonb_build_object('state', CASE WHEN coalesce(ok, false) THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN coalesce(ok, false) THEN 'Day-0 activation is stamped complete.'
                     ELSE 'Day-0 activation is not complete yet.' END);
  END IF;
  RETURN jsonb_build_object('state', 'manual', 'detail', 'Recorded by the admin in the wizard.');
END $function$;
CREATE OR REPLACE FUNCTION public.day0_wizard_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE cfg jsonb := public.day0_blueprint_cfg('client.day0_wizard');
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  RETURN jsonb_build_object(
    'settings', public.day0_blueprint_settings_json('client.day0_wizard'),
    'completed_at', (SELECT setup_completed_at FROM public.installation WHERE id = 1),
    'steps', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'step', s.step, 'status', s.status, 'choice', s.choice, 'detail', s.detail,
        'updated_at', s.updated_at,
        'required', CASE s.step
          WHEN 'positions' THEN coalesce((cfg ->> 'require_positions')::boolean, true)
          WHEN 'connectors' THEN coalesce((cfg ->> 'require_connectors')::boolean, false)
          WHEN 'initial_data' THEN coalesce((cfg ->> 'require_initial_data')::boolean, false)
          WHEN 'license' THEN true
          WHEN 'backup' THEN true
          ELSE true END,
        'link', CASE s.step
          WHEN 'branding' THEN '/admin/settings/client-setup/branding'
          WHEN 'positions' THEN '/admin/settings/access'
          WHEN 'connectors' THEN '/admin/settings/security/integrations'
          WHEN 'initial_data' THEN '/admin/settings/client-setup/import'
          WHEN 'identity' THEN '/admin/settings/identity'
          WHEN 'mfa' THEN '/admin/settings/security'
          WHEN 'license' THEN '/admin/settings/data/sales'
          WHEN 'backup' THEN '/admin/settings/client-setup/checklist'
          WHEN 'domain' THEN '/admin/settings/client-setup/checklist'
          ELSE '/admin/settings/client-setup/day0' END,
        'verify', public.day0_step_verify(s.step))
        ORDER BY array_position(ARRAY['domain','branding','identity','mfa','positions',
          'connectors','initial_data','license','backup','activation'], s.step))
      FROM public.installation_setup_steps s), '[]'::jsonb));
END $function$;
CREATE OR REPLACE FUNCTION public.link_rule_open_drafts(p_source uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  src public.register_records%ROWTYPE; rule record; data jsonb; k text;
  rid uuid; opened int := 0; dedupe text; who uuid; levels int;
BEGIN
  SELECT * INTO src FROM public.register_records
   WHERE id = p_source OR entity_id = p_source
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF src.state <> 'approved' THEN
    RETURN jsonb_build_object('opened', 0, 'skipped', 'not_approved',
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  FOR rule IN
    SELECT * FROM public.automation_link_rules r
     WHERE r.enabled AND r.action_kind = 'open_draft'
       AND r.register_key = src.register_key
       AND (r.record_type = '' OR r.record_type = coalesce(src.record_type, ''))
     ORDER BY r.sort_order
  LOOP
    dedupe := 'link-rule:' || rule.id::text || ':' || src.entity_id::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(dedupe, 0));
    IF EXISTS (SELECT 1 FROM public.register_records x
                WHERE x.register_key = rule.target_register
                  AND x.custom -> 'link_rule' ->> 'dedupe' = dedupe) THEN
      CONTINUE;
    END IF;
    data := '{}'::jsonb;
    FOR k IN SELECT jsonb_object_keys(rule.prefill) LOOP
      IF src.data ? (rule.prefill ->> k) THEN
        data := data || jsonb_build_object(k, src.data -> (rule.prefill ->> k));
      END IF;
    END LOOP;
    IF rule.link_field IS NOT NULL THEN
      data := data || jsonb_build_object(rule.link_field, src.entity_id::text);
    END IF;
    SELECT coalesce(d.levels_required, 2) INTO levels
      FROM public.register_definitions d WHERE d.register_key = rule.target_register;
    INSERT INTO public.register_records
      (entity_id, register_key, record_type, site_id, region_id, is_global,
       is_current, state, current_level, levels_required, data, custom,
       created_by, level_opened_at, source)
    VALUES (gen_random_uuid(), rule.target_register,
       nullif(rule.record_type, ''), src.site_id, src.region_id,
       src.site_id IS NULL, false, 'entry', 1, coalesce(levels, 2), data,
       jsonb_build_object('link_rule', jsonb_build_object(
         'dedupe', dedupe, 'rule_id', rule.id,
         'source_entity_id', src.entity_id, 'can_execute', false)),
       who, now(), 'automation')
    RETURNING id INTO rid;
    IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
      EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
        USING rid, who;
    END IF;
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('link-rule:open-draft:' || rule.id::text || ':' || src.entity_id::text,
            'link_rules', 'link_rule_draft_opened',
            jsonb_build_object('rule_id', rule.id, 'source_entity_id', src.entity_id,
              'target_register', rule.target_register, 'draft_id', rid,
              'can_execute', false),
            public.automation_event_subject_key(
              jsonb_build_object('source_entity_id', src.entity_id::text),
              'link-rule:open-draft:' || rule.id::text || ':' || src.entity_id::text))
    ON CONFLICT (dedupe_key) DO NOTHING;
    opened := opened + 1;
  END LOOP;
  RETURN jsonb_build_object('opened', opened, 'can_execute', false);
END $function$;
CREATE OR REPLACE FUNCTION public.qr_entity_info(p_type text, p_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE r jsonb;
BEGIN
  IF p_id IS NULL OR p_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN NULL;
  END IF;
  IF p_type = 'site' THEN
    SELECT jsonb_build_object('entity_type', 'site', 'entity_id', s.id::text, 'code', s.site_code,
      'name', s.name, 'name_ar', s.name_ar, 'project_id', s.project_id, 'site_id', s.id,
      'region_id', s.region_id, 'module', 'sites', 'assigned_party_id', NULL,
      'target_path', '/sites/' || s.id::text)
    INTO r FROM public.sites s WHERE s.id = p_id::uuid;
  ELSIF p_type = 'warehouse_lot' THEN
    SELECT jsonb_build_object('entity_type', 'warehouse_lot', 'entity_id', lo.id::text,
      'code', i.item_code || ' / ' || lo.lot_no, 'name', i.name, 'name_ar', NULL,
      'project_id', s.project_id, 'site_id', m.site_id, 'region_id', m.region_id,
      'module', 'warehouse', 'assigned_party_id', NULL, 'target_path', '/warehouse')
    INTO r FROM public.wh_movement_lots lo
      JOIN public.warehouse_items i ON i.id = lo.item_id
      JOIN public.wh_movements m ON m.id = lo.movement_id
      LEFT JOIN public.sites s ON s.id = m.site_id
     WHERE lo.id = p_id::uuid;
  ELSIF p_type = 'warehouse_serial' THEN
    SELECT jsonb_build_object('entity_type', 'warehouse_serial', 'entity_id', ws.id::text,
      'code', ws.serial_no, 'name', i.name, 'name_ar', NULL,
      'project_id', s.project_id, 'site_id', ws.site_id, 'region_id', ws.region_id,
      'module', 'warehouse', 'assigned_party_id', NULL, 'target_path', '/warehouse')
    INTO r FROM public.warehouse_serials ws
      JOIN public.warehouse_items i ON i.id = ws.item_id
      LEFT JOIN public.sites s ON s.id = ws.site_id
     WHERE ws.id = p_id::uuid;
  ELSIF p_type IN ('tools_equipment', 'as_built', 'deliverables', 'vehicle') THEN
    SELECT jsonb_build_object('entity_type', p_type, 'entity_id', rr.entity_id::text,
      'code', coalesce(nullif(rr.data ->> 'equipment_no', ''), nullif(rr.data ->> 'plate_no', ''),
                       nullif(rr.data ->> 'code', ''), nullif(rr.data ->> 'reference', ''), rr.entity_id::text),
      'name', coalesce(nullif(rr.data ->> 'name', ''), nullif(rr.data ->> 'title', ''), nullif(rr.data ->> 'model', '')),
      'name_ar', nullif(rr.data ->> 'name_ar', ''),
      'project_id', s.project_id, 'site_id', rr.site_id, 'region_id', rr.region_id,
      'module', CASE WHEN p_type = 'vehicle' THEN 'car_dispatcher' ELSE p_type END,
      'assigned_party_id', rr.external_party_id,
      'target_path', '/registers/' || rr.register_key || '?record=' || rr.entity_id::text)
    INTO r FROM public.register_records rr
      LEFT JOIN public.sites s ON s.id = rr.site_id
     WHERE rr.is_current AND rr.state <> 'voided'
       AND rr.register_key = CASE WHEN p_type = 'vehicle' THEN 'car_dispatcher' ELSE p_type END
       AND (p_type <> 'vehicle' OR rr.record_type = 'vehicle')
       AND (rr.id = p_id::uuid OR rr.entity_id = p_id::uuid)
     ORDER BY rr.version_no DESC LIMIT 1;
  ELSIF p_type = 'asset' THEN
    -- 999629 asset branch (REL-17): assets land with the O&M carriers;
    -- until then the kind answers NULL, never an error. Code/name only.
    IF to_regclass('public.assets') IS NOT NULL THEN
      EXECUTE $asset$
        SELECT jsonb_build_object('entity_type', 'asset', 'entity_id', a.id::text,
          'code', coalesce(to_jsonb(a) ->> 'asset_code', to_jsonb(a) ->> 'code', a.id::text),
          'name', coalesce(to_jsonb(a) ->> 'name', to_jsonb(a) ->> 'title'),
          'name_ar', to_jsonb(a) ->> 'name_ar',
          'project_id', s.project_id, 'site_id', nullif(to_jsonb(a) ->> 'site_id', '')::uuid,
          'region_id', nullif(to_jsonb(a) ->> 'region_id', '')::int,
          'module', 'sites', 'assigned_party_id', NULL,
          'target_path', '/assets/' || a.id::text)
          FROM public.assets a
          LEFT JOIN public.sites s ON s.id::text = to_jsonb(a) ->> 'site_id'
         WHERE a.id = $1
      $asset$ INTO r USING p_id::uuid;
    END IF;
  END IF;
  RETURN r;
END $function$;
CREATE OR REPLACE FUNCTION public.queue_engine_sweep()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  -- grant-gate: maintenance run by migrations and app_grants.sql; the application role has no EXECUTE
BEGIN
  EXECUTE $queue_sweep$
-- 8b. Canonical names everywhere a consumer can read them: the DB coverage
-- registry mirrors event-coverage-registry.ts, stored flow triggers are
-- migrated from legacy underscore events to the dotted names the emitters
-- now produce, and pending outbox rows are renamed in place. The settings
-- event keeps its one canonical name settings_changed: it is the stored
-- flow kind, the dispatch matcher (4297) and the PR2 trigger emit, so no
-- stored settings flow is touched and none can break on the rename.
DO $$
BEGIN
  IF to_regclass('public.automation_event_coverage_registry') IS NOT NULL THEN
    UPDATE public.automation_event_coverage_registry SET events = CASE unit
      WHEN 'pmo' THEN ARRAY['pmo.gate_decided','project.changed','portfolio.changed','programme.changed','plc.stage_transitioned','pmo.deleted']
      WHEN 'approval' THEN ARRAY['approval.changed','approval.deleted']
      WHEN 'task' THEN ARRAY['task.changed','task.deleted']
      WHEN 'register' THEN ARRAY['register.created','register.updated','register.deleted']
      WHEN 'finance' THEN ARRAY['finance.changed','finance.deleted']
      WHEN 'integration' THEN ARRAY['integration.changed','integration.deleted']
      WHEN 'notification' THEN ARRAY['notification.created','notification.changed','notification.deleted']
      WHEN 'report' THEN ARRAY['report.changed','report.deleted']
      WHEN 'document' THEN ARRAY['document.changed','document.deleted']
      WHEN 'calendar' THEN ARRAY['calendar.changed','calendar.deleted']
      WHEN 'settings' THEN ARRAY['settings_changed']
      WHEN 'daily_plan' THEN ARRAY['daily_plan.changed','daily_plan.deleted']
      ELSE events END, updated_at = now();
  END IF;
  IF to_regclass('public.automation_flows') IS NOT NULL THEN
    UPDATE public.automation_flows f
       SET trigger = jsonb_set(f.trigger, '{event}', to_jsonb(m.dotted))
      FROM (VALUES
        ('change_control_approved','change_control.approved'),
        ('gate_decided','pmo.gate_decided'),
        ('demand_accepted','pmo.demand_accepted'),
        ('approval_changed','approval.changed'),
        ('task_changed','task.changed'),
        ('finance_changed','finance.changed'),
        ('integration_changed','integration.changed'),
        ('notification_created','notification.created'),
        ('report_changed','report.changed'),
        ('document_changed','document.changed'),
        ('calendar_changed','calendar.changed'),
        ('daily_plan_changed','daily_plan.changed'),
        ('project_changed','project.changed'),
        ('portfolio_changed','portfolio.changed'),
        ('programme_changed','programme.changed'),
        ('plc_stage_transitioned','plc.stage_transitioned'),
        ('settings.changed','settings_changed')
      ) AS m(legacy, dotted)
     WHERE f.trigger ->> 'kind' = 'engine_event' -- AUTO-05: pmo_event names are matched normalised in dispatch, never rewritten
       AND f.trigger ->> 'event' = m.legacy AND m.legacy <> m.dotted;
  END IF;
  UPDATE public.automation_event_outbox o SET event = m.dotted
    FROM (VALUES
      ('approval_changed','approval.changed'),('task_changed','task.changed'),
      ('finance_changed','finance.changed'),('integration_changed','integration.changed'),
      ('notification_created','notification.created'),('report_changed','report.changed'),
      ('document_changed','document.changed'),('calendar_changed','calendar.changed'),
      ('daily_plan_changed','daily_plan.changed'),('settings.changed','settings_changed')
    ) AS m(legacy, dotted)
   WHERE o.status IN ('pending','processing') AND o.event = m.legacy;
END $$;

-- Grants on the legacy views: the definer functions that read/write the
-- old table names (ai48_trigger_tick, mail_enqueue_internal, the
-- dispatch/claim/mark doors) run as sham_definer/sham_definer, so the
-- views carry exactly the rights the dropped tables carried -- SELECT,
-- INSERT, UPDATE, DELETE for the definer roles, SELECT+UPDATE for the
-- reset owners on every view (mail_outbox is log-classified in
-- data_reset_plan, so the reset role needs SELECT+UPDATE on it) -- and
-- nothing for
-- PUBLIC. The INSTEAD OF trigger functions lose PUBLIC EXECUTE (they
-- fire as their owner; no direct caller). RLS/gates are untouched: the
-- views read the FORCE-RLS outbox as the view owner, as the tables did
-- through their definer policies, and app_grants.sql still revokes the
-- views from sham_app/sham_app after its blanket grant.
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai48_outbox','plc15_outbox','plc22_outbox',
                           'plc28_outbox','perf57_outbox',
                           'plc_governance_outbox','mail_outbox'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    IF (SELECT relkind FROM pg_class WHERE oid = ('public.' || t)::regclass) <> 'v' THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','sham_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.automation_event_subject_key(jsonb, text) TO %I', r);
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.legacy_notice_outbox_io() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.legacy_governance_outbox_io() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.legacy_mail_outbox_io() FROM PUBLIC;

-- Grants: queue doors follow the existing automation door pattern.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) OWNER TO sham_definer;
    ALTER FUNCTION public.queue_replay(uuid) OWNER TO sham_definer;
    ALTER FUNCTION public.automation_event_coverage_emit() OWNER TO sham_definer;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.queue_replay(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.automation_event_coverage_emit() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.queue_replay(uuid) TO sham_definer;
  END IF;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.queue_replay(uuid) TO sham_app;
  END IF;
END $$;
$queue_sweep$;
END
$function$;
CREATE OR REPLACE FUNCTION public.weather_forecast_json(p_sites uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE c jsonb := public.weather_config_json(); r jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.external_suspended_now() AND (c ->> 'enabled')::boolean AND p_sites IS NOT NULL AND cardinality(p_sites) > 0 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', w.site_id, 'provider', w.provider, 'fetched_at', w.fetched_at, 'days', w.forecast) ORDER BY w.site_id), '[]'::jsonb)
      INTO r FROM public.site_weather w WHERE w.site_id = ANY (p_sites[1:2000]) AND w.provider = c ->> 'provider';
  END IF;
  RETURN jsonb_build_object('enabled', (c ->> 'enabled')::boolean, 'provider', c ->> 'provider', 'days', (c ->> 'days')::int,
    'thresholds', jsonb_build_object('rain_mm', (c ->> 'rain_mm')::int, 'wind_kmh', (c ->> 'wind_kmh')::int, 'heat_c', (c ->> 'heat_c')::int), 'sites', r);
END
$function$;

-- 2. Rights. The new helper gets the owner of its siblings; no function here is open to PUBLIC.
ALTER FUNCTION public.weather_due_json_arc19_core(integer) OWNER TO sham_definer;
REVOKE ALL ON FUNCTION public.weather_due_json_arc19_core(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pmo_report_schedule_next(jsonb, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  public.admin_external_suspended_json(),
  public.admin_save_external_suspended(boolean,text,integer),
  public.admin_save_marketplace_packages(jsonb,text,integer),
  public.admin_save_marketplace_remote(jsonb,text,integer),
  public.external_suspended_now(),
  public.marketplace_packages_json(),
  public.marketplace_remote_json(),
  public.warehouse_stock_low_scan()
  TO sham_app;

-- 3. Links to parent rows that only an upgraded server had. A row that points nowhere is reported, never deleted.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('ai_hitl_approvals', 'ai_hitl_approvals_decided_by_f3236411_fk', 'FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('ai_hitl_approvals', 'ai_hitl_approvals_proposed_by_0d91811c_fk', 'FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('ai_review_flags', 'ai_review_flags_resolved_by_417b1419_fk', 'FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('ai_write_requests', 'ai_write_requests_edited_by_fc86158c_fk', 'FOREIGN KEY (edited_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('ai_write_requests', 'ai_write_requests_project_id_9e59b02a_fk', 'FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE RESTRICT'),
    ('google_meet_connection_tests', 'google_meet_connection_tests_created_by_4da9ce27_fk', 'FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('m365_connection_tests', 'm365_connection_tests_tested_by_49fd359e_fk', 'FOREIGN KEY (tested_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('m365_decision_queue', 'm365_decision_queue_meeting_id_0cb127d7_fk', 'FOREIGN KEY (meeting_id) REFERENCES public.connect_meetings(id) ON DELETE RESTRICT'),
    ('m365_file_events', 'm365_file_events_actor_id_04f06ce1_fk', 'FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('m365_file_links', 'm365_file_links_created_by_bd7d09f8_fk', 'FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('m365_oauth_states', 'm365_oauth_states_created_by_bd985fd7_fk', 'FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('mobile_build_attempts', 'mobile_build_attempts_actor_id_51de40d7_fk', 'FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('qr_labels', 'qr_labels_created_by_f1de313b_fk', 'FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('qr_labels', 'qr_labels_revoked_by_8de96c57_fk', 'FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('qr_labels', 'qr_labels_site_id_6d8c0948_fk', 'FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE RESTRICT'),
    ('qr_scan_log', 'qr_scan_log_actor_id_6cf2f559_fk', 'FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('qr_scan_log', 'qr_scan_log_project_id_7414fea7_fk', 'FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE RESTRICT'),
    ('secret_permissions', 'secret_permissions_updated_by_067077f3_fk', 'FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('secret_store', 'secret_store_updated_by_ff1cc316_fk', 'FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('teams_connection_tests', 'teams_connection_tests_created_by_c7247233_fk', 'FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('zoom_meetings', 'zoom_meetings_created_by_604c8322_fk', 'FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT'),
    ('zoom_oauth_states', 'zoom_oauth_states_created_by_60afcb43_fk', 'FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT')
  ) AS v(tbl, name, def)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || c.tbl)::regclass AND conname = c.name) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s NOT VALID', c.tbl, c.name, c.def);
      BEGIN
        EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', c.tbl, c.name);
      EXCEPTION WHEN foreign_key_violation THEN
        RAISE WARNING '%.%: rows without a parent exist; new rows are checked, these need cleaning: %', c.tbl, c.name, SQLERRM;
      END;
    END IF;
  END LOOP;
END $$;
-- Two links that only a first install had: a second key on a column that already has one with another delete rule.
ALTER TABLE public.project_register_links DROP CONSTRAINT IF EXISTS project_register_links_project_id_597a5a2d_fk;
ALTER TABLE public.steering_meeting_links DROP CONSTRAINT IF EXISTS steering_meeting_links_meeting_id_4766f58e_fk;

-- 4. QR labels for assets.
ALTER TABLE public.qr_labels DROP CONSTRAINT IF EXISTS qr_labels_entity_type_check;
ALTER TABLE public.qr_labels ADD CONSTRAINT qr_labels_entity_type_check CHECK ((entity_type = ANY (ARRAY['site'::text, 'warehouse_lot'::text, 'warehouse_serial'::text, 'tools_equipment'::text, 'vehicle'::text, 'as_built'::text, 'deliverables'::text, 'asset'::text])));

-- 5. Guards on kind + id pairs.
CREATE OR REPLACE TRIGGER rel_polymorphic_guard_trg BEFORE INSERT OR UPDATE ON public.ai_cited_records FOR EACH ROW EXECUTE FUNCTION rel_polymorphic_guard('record_kind', 'record_id');
CREATE OR REPLACE TRIGGER rel_polymorphic_guard_trg BEFORE INSERT OR UPDATE ON public.dashboard_share_links FOR EACH ROW EXECUTE FUNCTION rel_polymorphic_guard('target_kind', 'target_id');
CREATE OR REPLACE TRIGGER rel_polymorphic_guard_trg BEFORE INSERT OR UPDATE ON public.qr_labels FOR EACH ROW EXECUTE FUNCTION rel_polymorphic_guard('entity_type', 'entity_id');
CREATE OR REPLACE TRIGGER rel_polymorphic_guard_trg BEFORE INSERT OR UPDATE ON public.qr_scan_log FOR EACH ROW EXECUTE FUNCTION rel_polymorphic_guard('entity_type', 'entity_id');

-- 6. Policies: the same roles on both paths, without the retired login role, and project isolation for agile_releases.
ALTER POLICY rls_insert ON public.mobile_device_revocations TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_seed_write ON public.mobile_device_revocations TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_select ON public.mobile_device_revocations TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_update ON public.mobile_device_revocations TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_insert ON public.oauth_service_clients TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_seed_write ON public.oauth_service_clients TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_select ON public.oauth_service_clients TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_update ON public.oauth_service_clients TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_seed_write ON public.trust_activation_secrets TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_insert ON public.trust_keys TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_seed_write ON public.trust_keys TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_select ON public.trust_keys TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
ALTER POLICY rls_update ON public.trust_keys TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner;
DROP POLICY IF EXISTS project_isolation ON public.agile_releases;
CREATE POLICY project_isolation ON public.agile_releases AS RESTRICTIVE TO sham_app, sham_definer, sham_migrator, sham_reset_owner, sham_identity_owner
  USING (((NOT ( SELECT public.app_project_isolation_on() AS app_project_isolation_on)) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)))
  WITH CHECK (((NOT ( SELECT public.app_project_isolation_on() AS app_project_isolation_on)) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)));

-- 7. Settings registry: schema, scopes, screen and owner door of the keys whose row came from an older file.
UPDATE public.settings_registry r
   SET audit_policy = v.audit_policy,
       consumers = v.consumers,
       description = v.description,
       editor = v.editor,
       group_name = v.group_name,
       owner_door = v.owner_door,
       schema = v.schema,
       scopes = v.scopes,
       screen = v.screen,
       source = v.source,
       validation = v.validation
  FROM jsonb_populate_recordset(NULL::public.settings_registry, $reg$[
  {"key": "ai.actions.auto_allowlist", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Low-risk reversible capabilities allowed to auto-run. Empty by default.", "editor": {"order": 0, "control": "json", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions auto allowlist", "label_en": "Low-risk reversible capabilities allowed to auto-run. Empty by default."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "array", "items": {}}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {}},
  {"key": "ai.actions.caps.per_project_daily", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Auto-run cap per project per day (governance caps.per_project_daily).", "editor": {"order": 0, "control": "number", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions caps per project daily", "label_en": "Auto-run cap per project per day (governance caps.per_project_daily)."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"max": 5000, "min": 1}},
  {"key": "ai.actions.caps.per_user_daily", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Auto-run cap per user per day (governance caps.per_user_daily).", "editor": {"order": 0, "control": "number", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions caps per user daily", "label_en": "Auto-run cap per user per day (governance caps.per_user_daily)."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"max": 500, "min": 1}},
  {"key": "ai.actions.enabled", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Governed AI actions master switch. Off by default; the AI only proposes, can_execute=false always.", "editor": {"order": 0, "control": "switch", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions enabled", "label_en": "Governed AI actions master switch. Off by default; the AI only proposes, can_execute=false always."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "boolean"}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {}},
  {"key": "ai.actions.max_auto_per_day", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Auto-run cap per day (all users).", "editor": {"order": 0, "control": "number", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions max auto per day", "label_en": "Auto-run cap per day (all users)."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"max": 50000, "min": 1}},
  {"key": "ai.actions.max_auto_per_user_hour", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Auto-run cap per user per hour.", "editor": {"order": 0, "control": "number", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions max auto per user hour", "label_en": "Auto-run cap per user per hour."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"max": 10000, "min": 0}},
  {"key": "ai.actions.modes.change_control.create_draft", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Medium, confirm-only: auto_low_risk is clamped to confirm_to_run.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes change control create draft", "label_en": "Medium, confirm-only: auto_low_risk is clamped to confirm_to_run."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.change_control.governance_memo", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Governance Memo: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes change control governance memo", "label_en": "Governance Memo: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.change_control.impact_evaluation", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Impact Evaluation: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes change control impact evaluation", "label_en": "Impact Evaluation: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.change_control.risk_review", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Risk Review: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes change control risk review", "label_en": "Risk Review: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.draft.save_internal", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Execution mode: off|suggest_only|confirm_to_run|auto_low_risk.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes draft save internal", "label_en": "Execution mode: off|suggest_only|confirm_to_run|auto_low_risk."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.meeting.extract_action_items", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Medium, confirm-only: auto_low_risk is clamped to confirm_to_run.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes meeting extract action items", "label_en": "Medium, confirm-only: auto_low_risk is clamped to confirm_to_run."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.notification.send_internal_draft", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Medium, confirm-only draft; sending stays a human act.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes notification send internal draft", "label_en": "Medium, confirm-only draft; sending stays a human act."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.record.add_tag", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Execution mode: off|suggest_only|confirm_to_run|auto_low_risk.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes record add tag", "label_en": "Execution mode: off|suggest_only|confirm_to_run|auto_low_risk."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.reminder.create_self", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Execution mode: off|suggest_only|confirm_to_run|auto_low_risk.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes reminder create self", "label_en": "Execution mode: off|suggest_only|confirm_to_run|auto_low_risk."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.task.create_draft", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Medium, confirm-only: auto_low_risk is clamped to confirm_to_run.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes task create draft", "label_en": "Medium, confirm-only: auto_low_risk is clamped to confirm_to_run."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.modes.ticket.classify", "audit_policy": {"confirm": false, "step_up": true, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Execution mode: off|suggest_only|confirm_to_run|auto_low_risk.", "editor": {"order": 0, "control": "select", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions modes ticket classify", "label_en": "Execution mode: off|suggest_only|confirm_to_run|auto_low_risk."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"enum": ["off", "suggest_only", "confirm_to_run", "auto_low_risk"]}},
  {"key": "ai.actions.proposal_ttl_hours", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Proposal time-to-live in hours (default 24).", "editor": {"order": 0, "control": "number", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions proposal ttl hours", "label_en": "Proposal time-to-live in hours (default 24)."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"max": 168, "min": 1}},
  {"key": "ai.actions.undo_window_minutes", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "Governed AI actions", "route": "/ai/actions", "surface": "api"}], "description": "Undo window for reversible applied actions, minutes (default 60).", "editor": {"order": 0, "control": "number", "section": "ai-actions", "label_ar": "الذكاء الاصطناعي: ai actions undo window minutes", "label_en": "Undo window for reversible applied actions, minutes (default 60)."}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["system", "global"], "screen": "/admin/settings/ai-actions", "source": "999992 ai governed actions", "validation": {"max": 1440, "min": 0}},
  {"key": "ai.registry_citations_eval", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات الذكاء الاصطناعي", "en": "AI settings screen", "route": "/admin/settings/ai", "surface": "web"}], "description": "AI registry + citations + eval enforcement (999693, item 81): citation verification mode, freshness window, eval thresholds, regression drop and rollback advice. Shipped OFF.", "editor": {"order": 81, "control": "json", "section": "ai/governance", "label_ar": "إنفاذ استشهادات الذكاء الاصطناعي وتقييمه", "label_en": "AI citations & evaluation enforcement"}, "group_name": "ai", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["enabled", "citation_mode", "min_citations", "eval_category_min", "require_citations", "eval_min_pass_rate", "eval_regression_drop", "feedback_window_days", "block_stale_citations", "freshness_max_age_days", "rollback_on_regression"], "properties": {"enabled": {"type": "boolean"}, "citation_mode": {"type": "string", "maxLength": 4000}, "min_citations": {"type": "integer"}, "eval_category_min": {"type": "object", "required": ["masking", "refusal", "rls_leak", "citations", "arabic_telecom"], "properties": {"masking": {"type": "integer"}, "refusal": {"type": "integer"}, "rls_leak": {"type": "integer"}, "citations": {"type": "integer"}, "arabic_telecom": {"type": "number"}}}, "require_citations": {"type": "boolean"}, "eval_min_pass_rate": {"type": "number"}, "eval_regression_drop": {"type": "number"}, "feedback_window_days": {"type": "integer"}, "block_stale_citations": {"type": "boolean"}, "freshness_max_age_days": {"type": "integer"}, "rollback_on_regression": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/admin/settings/ai", "source": "ai registry citations eval (999693)", "validation": {"required_keys": ["enabled", "citation_mode", "require_citations", "min_citations", "freshness_max_age_days", "block_stale_citations", "eval_min_pass_rate", "eval_regression_drop", "rollback_on_regression", "feedback_window_days"]}},
  {"key": "automation.control_tower", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة الأتمتة، قسم برج المراقبة", "en": "Automation screen, Control Tower section", "route": "/admin/settings/alerts/automation", "surface": "web"}], "description": "Automation Control Tower (migration 99962): unified rule-engine switches and priorities plus silent-failure thresholds for jobs, loops, connectors and automation. Defaults preserve today's behaviour (all on).", "editor": {"order": 102, "control": "json", "section": "alerts/automation", "label_ar": "برج مراقبة الأتمتة", "label_en": "Automation Control Tower"}, "group_name": "automation", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["enabled", "engines", "notify_admins", "silent_enabled", "alert_repeat_hours", "success_stale_hours", "connector_stale_hours", "scan_interval_minutes", "heartbeat_stale_minutes"], "properties": {"enabled": {"type": "boolean"}, "engines": {"type": "object", "required": ["alert_rules", "derive_rules", "link_triggers", "automation_flows"], "properties": {"alert_rules": {"type": "object", "required": ["enabled", "priority"], "properties": {"enabled": {"type": "boolean"}, "priority": {"type": "integer"}}}, "derive_rules": {"type": "object", "required": ["enabled", "priority"], "properties": {"enabled": {"type": "boolean"}, "priority": {"type": "integer"}}}, "link_triggers": {"type": "object", "required": ["enabled", "priority"], "properties": {"enabled": {"type": "boolean"}, "priority": {"type": "integer"}}}, "automation_flows": {"type": "object", "required": ["enabled", "priority"], "properties": {"enabled": {"type": "boolean"}, "priority": {"type": "integer"}}}}}, "notify_admins": {"type": "boolean"}, "silent_enabled": {"type": "boolean"}, "alert_repeat_hours": {"type": "integer"}, "success_stale_hours": {"type": "integer"}, "connector_stale_hours": {"type": "integer"}, "scan_interval_minutes": {"type": "integer"}, "heartbeat_stale_minutes": {"type": "integer"}}}, "scopes": ["global"], "screen": "/admin/settings/alerts/automation", "source": "automation control tower (99962): key seeded by this migration, declared with its complete seed default", "validation": {"required_keys": ["enabled", "silent_enabled", "notify_admins", "heartbeat_stale_minutes", "success_stale_hours", "connector_stale_hours", "alert_repeat_hours", "scan_interval_minutes", "engines"]}},
  {"key": "automation.reliability", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "Automation reliability OPS-01..05 settings (echo guard, conflict default, saga retries, ownership transfer, dry-run gate).", "route": "/settings/automation-reliability", "surface": "web"}], "description": "Automation reliability OPS-01..05 settings (echo guard, conflict default, saga retries, ownership transfer, dry-run gate).", "editor": {"label_ar": "إعداد automation", "label_en": "Automation Reliability"}, "group_name": "automation", "owner_door": "admin_save_automation_reliability_settings", "schema": {"type": "object", "required": ["enabled", "version", "echo_guard_enabled", "saga_retry_minutes", "dry_run_max_targets", "dry_run_valid_hours", "default_max_hop_depth", "max_hop_depth_ceiling", "saga_compensation_alert", "conflict_default_strategy", "conflict_review_sla_hours", "saga_max_attempts_default", "ownership_transfer_enabled", "dry_run_required_before_activation"], "properties": {"enabled": {"type": "boolean"}, "version": {"type": "integer"}, "echo_guard_enabled": {"type": "boolean"}, "saga_retry_minutes": {"type": "integer"}, "dry_run_max_targets": {"type": "integer"}, "dry_run_valid_hours": {"type": "integer"}, "default_max_hop_depth": {"type": "integer"}, "max_hop_depth_ceiling": {"type": "integer"}, "saga_compensation_alert": {"type": "boolean"}, "conflict_default_strategy": {"type": "string", "maxLength": 4000}, "conflict_review_sla_hours": {"type": "integer"}, "saga_max_attempts_default": {"type": "integer"}, "ownership_transfer_enabled": {"type": "boolean"}, "dry_run_required_before_activation": {"type": "boolean"}}}, "scopes": ["system", "global"], "screen": "/admin/settings/automation-reliability", "source": "99958_automation_reliability_ops01_05", "validation": {}},
  {"key": "automation.sector_blueprints", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "شاشة المخططات القطاعية", "en": "Sector blueprints screen", "route": "/admin/settings/alerts/sector-blueprints", "surface": "web"}], "description": "Sector automation blueprints settings (migration 99974), off by default.", "editor": {"order": 95, "control": "json", "section": "alerts/sector-blueprints", "label_ar": "مخططات الأتمتة القطاعية", "label_en": "Sector automation blueprints"}, "group_name": "automation", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["enabled", "allow_delete", "max_instances", "require_preview", "allow_register_rules", "default_enabled_on_apply"], "properties": {"enabled": {"type": "boolean"}, "allow_delete": {"type": "boolean"}, "max_instances": {"type": "integer"}, "require_preview": {"type": "boolean"}, "allow_register_rules": {"type": "boolean"}, "default_enabled_on_apply": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/admin/settings/alerts/sector-blueprints", "source": "day0 sector blueprints (99974): key seeded and declared by this migration", "validation": {"required_keys": ["enabled", "require_preview", "allow_register_rules", "max_instances", "default_enabled_on_apply", "allow_delete"]}},
  {"key": "calendar.official_confirmed", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "True once the official holiday calendar for the current and next year has been entered and confirmed.", "route": "/settings/calendar-confirmation", "surface": "web"}], "description": "True once the official holiday calendar for the current and next year has been entered and confirmed.", "editor": {"order": 0, "control": "switch", "section": null, "label_ar": "التقويم: calendar official confirmed", "label_en": "Calendar Official Confirmed"}, "group_name": "calendar", "owner_door": "admin_set_calendar_confirmation", "schema": {"type": "boolean"}, "scopes": ["system", "global"], "screen": "/admin/settings/calendar-confirmation", "source": "settings-completeness audit P17 (code scan)", "validation": {}},
  {"key": "client.day0_wizard", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "شاشة معالج يوم صفر", "en": "Day-0 wizard screen", "route": "/admin/settings/client-setup/day0", "surface": "web"}], "description": "Day-0 onboarding wizard settings (migration 99974).", "editor": {"order": 90, "control": "json", "section": "client-setup/day0", "label_ar": "معالج إعداد يوم صفر", "label_en": "Day-0 onboarding wizard"}, "group_name": "client", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["enabled", "show_banner", "require_reason", "require_positions", "require_connectors", "allow_skip_optional", "require_initial_data"], "properties": {"enabled": {"type": "boolean"}, "show_banner": {"type": "boolean"}, "require_reason": {"type": "boolean"}, "require_positions": {"type": "boolean"}, "require_connectors": {"type": "boolean"}, "allow_skip_optional": {"type": "boolean"}, "require_initial_data": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/admin/settings/client-setup/day0", "source": "day0 sector blueprints (99974): key seeded and declared by this migration", "validation": {"required_keys": ["enabled", "show_banner", "require_positions", "require_connectors", "require_initial_data", "allow_skip_optional", "require_reason"]}},
  {"key": "committee.policy_links", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "تقرير سياسة اللجنة", "en": "Committee policy report", "route": "/reports/committee-policy", "surface": "web"}], "description": "Committee policy link report (migration 10602, m209). The report itself is on by default; the cadence is how often the mapping is re-checked.", "editor": {"order": 110, "control": "json", "section": "committee", "label_ar": "روابط سياسة اللجنة", "label_en": "Committee policy links"}, "group_name": "committee", "owner_door": "admin_set_committee_policy_links", "schema": {"type": "object", "required": ["enabled", "version", "show_on_mobile", "notify_on_change", "show_steering_link", "review_cadence_days"], "properties": {"enabled": {"type": "boolean"}, "version": {"type": "integer"}, "show_on_mobile": {"type": "boolean"}, "notify_on_change": {"type": "boolean"}, "show_steering_link": {"type": "boolean"}, "review_cadence_days": {"type": "integer"}}}, "scopes": ["global"], "screen": "/reports/committee-policy", "source": "committee policy links guard (99993): key seeded by 10602 before the settings registry, declared with its seed default", "validation": {"required_keys": ["enabled", "review_cadence_days", "notify_on_change", "show_on_mobile", "show_steering_link", "version"]}},
  {"key": "connect.policies", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات Connect المتقدمة", "en": "Connect advanced settings screen", "route": "/admin/settings/connect/advanced", "surface": "web"}], "description": "Connect admin policies: file size limit, message retention, link previews and push notifications (migration 99979).", "editor": {"order": 113, "control": "json", "section": "connect/advanced", "label_ar": "سياسات Connect", "label_en": "Connect policies"}, "group_name": "connect", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["max_file_mb", "link_previews", "push_quiet_end", "retention_days", "push_quiet_start", "push_notifications"], "properties": {"max_file_mb": {"type": "integer"}, "link_previews": {"type": "boolean"}, "push_quiet_end": {}, "retention_days": {"type": "integer"}, "push_quiet_start": {}, "push_notifications": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/admin/settings/connect/advanced", "source": "connector activation framework (99979)", "validation": {"required_keys": ["max_file_mb", "retention_days", "link_previews", "push_notifications", "push_quiet_start", "push_quiet_end"]}},
  {"key": "document_engine", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات محرك المستندات", "en": "Document engine settings screen", "route": "/admin/settings/data/document-engine", "surface": "web"}], "description": "Unified Document & Template Engine switches, preview/approval/rollback, mapping wizard, caps and retention (12703).", "editor": {"order": 102, "control": "json", "section": "data/document-engine", "label_ar": "محرك المستندات والقوالب", "label_en": "Document & template engine"}, "group_name": "data", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["enabled", "cleanup_dates", "cleanup_lists", "allow_rollback", "export_enabled", "import_enabled", "notify_on_done", "max_preview_rows", "require_approval", "notify_on_failure", "cleanup_whitespace", "job_retention_days", "template_generation", "audit_retention_days", "unattended_schedules", "master_import_enabled", "rollback_window_hours", "mapping_wizard_enabled", "max_schedules_per_user", "mapping_min_score_percent", "scheduled_exports_enabled", "schedule_min_interval_hours", "require_preview_before_apply"], "properties": {"enabled": {"type": "boolean"}, "cleanup_dates": {"type": "boolean"}, "cleanup_lists": {"type": "boolean"}, "allow_rollback": {"type": "boolean"}, "export_enabled": {"type": "boolean"}, "import_enabled": {"type": "boolean"}, "notify_on_done": {"type": "boolean"}, "max_preview_rows": {"type": "integer"}, "require_approval": {"type": "boolean"}, "notify_on_failure": {"type": "boolean"}, "cleanup_whitespace": {"type": "boolean"}, "job_retention_days": {"type": "integer"}, "template_generation": {"type": "boolean"}, "audit_retention_days": {"type": "integer"}, "unattended_schedules": {"type": "boolean"}, "master_import_enabled": {"type": "boolean"}, "rollback_window_hours": {"type": "integer"}, "mapping_wizard_enabled": {"type": "boolean"}, "max_schedules_per_user": {"type": "integer"}, "mapping_min_score_percent": {"type": "integer"}, "scheduled_exports_enabled": {"type": "boolean"}, "schedule_min_interval_hours": {"type": "integer"}, "require_preview_before_apply": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/admin/settings/data/document-engine", "source": "document engine registry guard (99961): key seeded by 12703 before the settings registry, declared with its complete seed default", "validation": {"required_keys": ["enabled", "template_generation", "import_enabled", "master_import_enabled", "export_enabled", "scheduled_exports_enabled", "unattended_schedules", "require_preview_before_apply", "require_approval", "allow_rollback", "rollback_window_hours", "mapping_wizard_enabled", "mapping_min_score_percent", "cleanup_whitespace", "cleanup_dates", "cleanup_lists", "max_preview_rows", "max_schedules_per_user", "schedule_min_interval_hours", "audit_retention_days", "job_retention_days", "notify_on_done", "notify_on_failure"]}},
  {"key": "documents.qc_settings_version", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": null, "route": "/settings/documents-qc", "surface": "web"}], "description": null, "editor": {"order": 0, "control": "number", "section": null, "label_ar": "المستندات: documents qc settings version", "label_en": "Documents Qc Settings Version"}, "group_name": "documents", "owner_door": "admin_save_documents_qc", "schema": {"type": "integer"}, "scopes": ["system", "global"], "screen": "/admin/settings/documents-qc", "source": "settings-completeness audit P17 (code scan)", "validation": {}},
  {"key": "erp.enabled", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "قيم النظام: ERP", "en": "System values: erp", "route": "/admin/settings/data/values", "surface": "web"}], "description": "ERP mirror on (migration 7230 catalogue row): off by default.", "editor": {"order": 0, "control": "bool", "section": "data/values", "label_ar": "تشغيل مرآة ERP", "label_en": "ERP mirror on"}, "group_name": "erp", "owner_door": "admin_save_system_values", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/system-values/erp", "source": "settings registry guard (99978): key added by 7230 before the registry, declared with its catalogue default", "validation": {}},
  {"key": "erp.max_items_per_run", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "قيم النظام: ERP", "en": "System values: erp", "route": "/admin/settings/data/values", "surface": "web"}], "description": "Most ERP items mirrored per run (1 to 500, migration 7230 catalogue row).", "editor": {"order": 2, "control": "number", "section": "data/values", "label_ar": "أقصى عناصر في التشغيل", "label_en": "Most items per run"}, "group_name": "erp", "owner_door": "admin_save_system_values", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/system-values/erp", "source": "settings registry guard (99978): key added by 7230 before the registry, declared with its catalogue default", "validation": {"max": 500, "min": 1}},
  {"key": "erp.sync_interval_minutes", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "قيم النظام: ERP", "en": "System values: erp", "route": "/admin/settings/data/values", "surface": "web"}], "description": "ERP mirror sync interval in minutes (5 to 1440, migration 7230 catalogue row).", "editor": {"order": 1, "control": "number", "section": "data/values", "label_ar": "فترة المزامنة (دقائق)", "label_en": "Sync interval (minutes)"}, "group_name": "erp", "owner_door": "admin_save_system_values", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/system-values/erp", "source": "settings registry guard (99978): key added by 7230 before the registry, declared with its catalogue default", "validation": {"max": 1440, "min": 5}},
  {"key": "field_assignments.lifecycle", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": "التكليفات الميدانية", "en": "Field Assignments", "route": "/registers/field_assignments", "surface": "web"}], "description": "Field assignment renewal/closure automation (999641): enabled switch and renewal warn days before planned end; alerts the assignment owner and PM, escalates expiry/open custody to FIN_ADVISOR, FLEET_DISPATCHER and PMO Command Center.", "editor": {"order": 66, "control": "json", "section": "alerts/automations", "label_ar": "دورة حياة التكليفات الميدانية", "label_en": "Field assignment lifecycle"}, "group_name": "field_assignments", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["enabled", "renewal_warn_days"], "properties": {"enabled": {"type": "boolean"}, "renewal_warn_days": {"type": "integer"}}}, "scopes": ["global"], "screen": "/registers/field_assignments", "source": "field assignments centralization (999641)", "validation": {"required_keys": ["enabled", "renewal_warn_days"]}},
  {"key": "imports.async_rows", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": null, "route": "/settings/imports", "surface": "web"}], "description": null, "editor": {"order": 0, "control": "number", "section": null, "label_ar": "الاستيراد: imports async rows", "label_en": "Imports Async Rows"}, "group_name": "imports", "owner_door": "admin_set_imports_async_rows", "schema": {"type": "integer"}, "scopes": ["system", "global"], "screen": "/admin/settings/imports", "source": "settings-completeness audit P17 (code scan)", "validation": {}},
  {"key": "integrations.self_healing", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات الإرسال الصادر", "en": "Outbound settings screen", "route": "/admin/settings/alerts/outbound", "surface": "web"}], "description": "Connector self-healing settings (12702): OAuth auto-refresh, adaptive backoff, DLQ replay, health alerts. Changed only through admin_save_suppression_settings.", "editor": {"order": 111, "control": "json", "section": "integrations/outbound", "label_ar": "الشفاء الذاتي للموصلات", "label_en": "Connector self-healing"}, "group_name": "integrations", "owner_door": "admin_save_suppression_settings", "schema": {"type": "object", "required": ["enabled", "version", "health_alert", "tick_minutes", "circuit_probe", "dlq_auto_replay", "adaptive_backoff", "dlq_max_per_tick", "oauth_auto_refresh", "oauth_lead_minutes", "oauth_max_per_tick", "backoff_max_seconds", "backoff_base_seconds", "backoff_max_attempts", "health_degraded_threshold"], "properties": {"enabled": {"type": "boolean"}, "version": {"type": "integer"}, "health_alert": {"type": "boolean"}, "tick_minutes": {"type": "integer"}, "circuit_probe": {"type": "boolean"}, "dlq_auto_replay": {"type": "boolean"}, "adaptive_backoff": {"type": "boolean"}, "dlq_max_per_tick": {"type": "integer"}, "oauth_auto_refresh": {"type": "boolean"}, "oauth_lead_minutes": {"type": "integer"}, "oauth_max_per_tick": {"type": "integer"}, "backoff_max_seconds": {"type": "integer"}, "backoff_base_seconds": {"type": "integer"}, "backoff_max_attempts": {"type": "integer"}, "health_degraded_threshold": {"type": "integer"}}}, "scopes": ["global"], "screen": "/admin/settings/integrations/outbound", "source": "connector self-healing guard (999945): key seeded by 12702 before the settings registry, declared with its complete seed default", "validation": {"required_keys": ["version", "enabled"]}},
  {"key": "jira.enabled", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "قيم النظام: Jira", "en": "System values: jira", "route": "/admin/settings/data/values", "surface": "web"}], "description": "Jira issue mirror on (migration 7230): off by default, the interval job mirrors the configured project only while this is on.", "editor": {"order": 0, "control": "bool", "section": "data/values", "label_ar": "تشغيل مرآة Jira", "label_en": "Jira mirror on"}, "group_name": "jira", "owner_door": "admin_save_system_values", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/system-values/jira", "source": "settings registry guard (99978): key added by 7230 before the registry, declared with its catalogue default", "validation": {}},
  {"key": "jira.max_items_per_run", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "قيم النظام: Jira", "en": "System values: jira", "route": "/admin/settings/data/values", "surface": "web"}], "description": "Most Jira issues mirrored per run (1 to 200, migration 7230).", "editor": {"order": 2, "control": "number", "section": "data/values", "label_ar": "أقصى قضايا في التشغيل", "label_en": "Most issues per run"}, "group_name": "jira", "owner_door": "admin_save_system_values", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/system-values/jira", "source": "settings registry guard (99978): key added by 7230 before the registry, declared with its catalogue default", "validation": {"max": 200, "min": 1}},
  {"key": "jira.sync_interval_minutes", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "قيم النظام: Jira", "en": "System values: jira", "route": "/admin/settings/data/values", "surface": "web"}], "description": "Jira mirror sync interval in minutes (5 to 1440, migration 7230).", "editor": {"order": 1, "control": "number", "section": "data/values", "label_ar": "فترة المزامنة (دقائق)", "label_en": "Sync interval (minutes)"}, "group_name": "jira", "owner_door": "admin_save_system_values", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/system-values/jira", "source": "settings registry guard (99978): key added by 7230 before the registry, declared with its catalogue default", "validation": {"max": 1440, "min": 5}},
  {"key": "jobs.durable", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "شاشة تشغيل المهام", "en": "Job runs screen", "route": "/logs/job-runs", "surface": "web"}], "description": "Durable job engine (migrations 99981/99982): PostgreSQL SKIP LOCKED queue automation switch, concurrency, poll interval, lease, retention, default attempts, retry backoff and the per-kind circuit breaker (threshold, open seconds, half-open probes, success threshold, alert).", "editor": {"order": 102, "control": "json", "section": "logs/job-runs", "label_ar": "محرك المهام المتين", "label_en": "Durable job engine"}, "group_name": "automation", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["circuit", "enabled", "poll_ms", "concurrency", "lease_seconds", "retention_days", "backoff_cap_seconds", "backoff_base_seconds", "default_max_attempts"], "properties": {"circuit": {"type": "object", "required": ["alert", "enabled", "open_seconds", "half_open_probes", "failure_threshold", "success_threshold"], "properties": {"alert": {"type": "boolean"}, "enabled": {"type": "boolean"}, "open_seconds": {"type": "integer"}, "half_open_probes": {"type": "integer"}, "failure_threshold": {"type": "integer"}, "success_threshold": {"type": "integer"}}}, "enabled": {"type": "boolean"}, "poll_ms": {"type": "integer"}, "concurrency": {"type": "integer"}, "lease_seconds": {"type": "integer"}, "retention_days": {"type": "integer"}, "backoff_cap_seconds": {"type": "integer"}, "backoff_base_seconds": {"type": "integer"}, "default_max_attempts": {"type": "integer"}}}, "scopes": ["global"], "screen": "/logs/job-runs", "source": "settings registry durable jobs key (99982): key seeded by the durable job engine carrier, declared with its complete seed default", "validation": {"required_keys": ["enabled", "concurrency", "poll_ms", "lease_seconds", "retention_days", "default_max_attempts", "backoff_base_seconds", "backoff_cap_seconds", "circuit"]}},
  {"key": "mail.bounce", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات البريد", "en": "Mail settings screen", "route": "/admin/settings/alerts/mail", "surface": "web"}], "description": "Mail bounce/complaint webhook (signed), suppression list, admin notification (99985). Off by default; signing secret sealed separately, write-only, rotated from the secrets screen.", "editor": {"order": 103, "control": "json", "section": "alerts/mail", "label_ar": "ارتداد البريد وقائمة الكبح", "label_en": "Mail bounce and suppression"}, "group_name": "mail", "owner_door": "mail_bounce_cfg_save", "schema": {"type": "object", "required": ["enabled", "provider", "notify_admins", "exempt_mandatory", "soft_window_days", "suppress_dropped", "suppression_days", "suppress_complaint", "suppress_hard_bounce", "rate_limit_per_minute", "soft_bounce_threshold"], "properties": {"enabled": {"type": "boolean"}, "provider": {"type": "string", "maxLength": 4000}, "notify_admins": {"type": "boolean"}, "exempt_mandatory": {"type": "boolean"}, "soft_window_days": {"type": "integer"}, "suppress_dropped": {"type": "boolean"}, "suppression_days": {"type": "integer"}, "suppress_complaint": {"type": "boolean"}, "suppress_hard_bounce": {"type": "boolean"}, "rate_limit_per_minute": {"type": "integer"}, "soft_bounce_threshold": {"type": "integer"}}}, "scopes": ["global"], "screen": "/admin/settings/alerts/mail", "source": "security completion (99985): key seeded and declared in the same migration", "validation": {"required_keys": ["enabled"]}},
  {"key": "mail.module", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": "The mail module switch.", "route": "/mailbox/module", "surface": "web"}], "description": "The mail module switch.", "editor": {"order": 0, "control": "json", "section": null, "label_ar": "البريد: mail module", "label_en": "Mail Module"}, "group_name": "mail", "owner_door": "admin_set_mail_module", "schema": {"type": "object", "required": ["enabled", "version"], "properties": {"enabled": {"type": "boolean"}, "version": {"type": "integer"}}}, "scopes": ["system", "global"], "screen": "/mailbox/module", "source": "settings-completeness audit P17 (code scan)", "validation": {}},
  {"key": "master_export.schedules", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": null, "route": "/exports/schedules", "surface": "web"}], "description": null, "editor": {"order": 0, "control": "json", "section": null, "label_ar": "إعدادات: master export schedules", "label_en": "Master Export Schedules"}, "group_name": "master_export", "owner_door": "export_schedule_save", "schema": {"type": "object", "required": ["items"], "properties": {"items": {"type": "array", "items": {}}}}, "scopes": ["system", "global"], "screen": "/exports/schedules", "source": "settings-completeness audit P17 (code scan)", "validation": {}},
  {"key": "mobile.build_guard", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات البريد", "en": "Mail settings screen", "route": "/admin/settings/alerts/mail", "surface": "web"}], "description": "Mobile build trigger limits, server_url allowlist (exact https origins, fail closed when empty), the one build repository and PAT expiry for the fine-grained Actions-only token (99985).", "editor": {"order": 104, "control": "json", "section": "alerts/mail", "label_ar": "حدود إطلاق البناء", "label_en": "Build trigger limits"}, "group_name": "mobile", "owner_door": "build_guard_cfg_save", "schema": {"type": "object", "required": ["pat_expires_at", "build_repository", "release_per_hour", "dispatch_per_hour", "token_ttl_minutes", "exchange_per_15min", "server_url_allowlist"], "properties": {"pat_expires_at": {}, "build_repository": {"type": "string", "maxLength": 4000}, "release_per_hour": {"type": "integer"}, "dispatch_per_hour": {"type": "integer"}, "token_ttl_minutes": {"type": "integer"}, "exchange_per_15min": {"type": "integer"}, "server_url_allowlist": {"type": "array", "items": {}}}}, "scopes": ["global"], "screen": "/admin/settings/alerts/mail", "source": "security completion (99985): key seeded and declared in the same migration", "validation": {"required_keys": ["dispatch_per_hour"]}},
  {"key": "notifications.personal", "audit_policy": {"confirm": false, "step_up": false, "reason_required": true}, "consumers": [{"ar": null, "en": null, "route": "/admin/notification-personal", "surface": "web"}], "description": null, "editor": {"order": 0, "control": "json", "section": null, "label_ar": "الإشعارات: notifications personal", "label_en": "Notifications Personal"}, "group_name": "notifications", "owner_door": "notif_personal_set", "schema": {"type": "object", "required": ["version"], "properties": {"version": {"type": "integer"}}}, "scopes": ["system", "global"], "screen": "/admin/notification-personal", "source": "settings-completeness audit P17 (code scan)", "validation": {}},
  {"key": "outbound.suppression", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات الإرسال الصادر", "en": "Outbound settings screen", "route": "/admin/settings/alerts/outbound", "surface": "web"}], "description": "Unified bounce/suppression policy for every outbound channel (12702). Changed only through admin_save_suppression_settings.", "editor": {"order": 110, "control": "json", "section": "integrations/outbound", "label_ar": "الارتداد والحظر", "label_en": "Bounce and suppression"}, "group_name": "integrations", "owner_door": "admin_save_suppression_settings", "schema": {"type": "object", "required": ["kinds", "enabled", "version", "channels", "expiry_days", "notify_admins", "soft_threshold", "exempt_mandatory", "feedback_enabled", "soft_window_days", "feedback_rate_per_minute"], "properties": {"kinds": {"type": "object", "required": ["gone", "manual", "blocked", "dropped", "complaint", "hard_bounce", "soft_bounce", "unsubscribed", "invalid_recipient"], "properties": {"gone": {"type": "boolean"}, "manual": {"type": "boolean"}, "blocked": {"type": "boolean"}, "dropped": {"type": "boolean"}, "complaint": {"type": "boolean"}, "hard_bounce": {"type": "boolean"}, "soft_bounce": {"type": "boolean"}, "unsubscribed": {"type": "boolean"}, "invalid_recipient": {"type": "boolean"}}}, "enabled": {"type": "boolean"}, "version": {"type": "integer"}, "channels": {"type": "object", "required": [], "properties": {}}, "expiry_days": {"type": "integer"}, "notify_admins": {"type": "boolean"}, "soft_threshold": {"type": "integer"}, "exempt_mandatory": {"type": "boolean"}, "feedback_enabled": {"type": "boolean"}, "soft_window_days": {"type": "integer"}, "feedback_rate_per_minute": {"type": "integer"}}}, "scopes": ["global"], "screen": "/admin/settings/integrations/outbound", "source": "outbound suppression guard (999945): key seeded by 12702 before the settings registry, declared with its complete seed default", "validation": {"required_keys": ["version", "enabled"]}},
  {"key": "pmo.project_orchestration", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "حدود الاعتماد وإعدادات حوكمة PMO", "en": "Approval limits and PMO governance settings", "route": "/settings/approval-limits", "surface": "web"}, {"ar": "أبواب بدء PLC والتفعيل", "en": "PLC initiation and activation doors", "route": "pmo/plc-creation", "surface": "api"}], "description": "Project establishment orchestration and payment milestones (folded from duplicate #4451 into survivors #4450/#4452): the PLC -> initiation plans -> WBS -> stage gates -> steering chain enforced at activation, and PO/IPC-linked payment milestones with optional computational weight. Off by default.", "editor": {"order": 104, "control": "json", "section": "pmo/governance", "label_ar": "تنسيق تأسيس المشروع ومراحل الدفع", "label_en": "Project orchestration & payment milestones"}, "group_name": "pmo", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["enabled", "can_execute", "require_wbs", "stage_gate_keys", "require_steering", "payment_milestone", "require_plc_package", "require_stage_gates", "require_wbs_dictionary", "initiation_plan_domains", "require_initiation_plans"], "properties": {"enabled": {"type": "boolean"}, "can_execute": {"type": "boolean"}, "require_wbs": {"type": "boolean"}, "stage_gate_keys": {"type": "array", "items": {"type": "string", "maxLength": 4000}}, "require_steering": {"type": "boolean"}, "payment_milestone": {"type": "object", "required": ["enabled", "require_po", "require_ipc", "weight_group", "require_approval"], "properties": {"enabled": {"type": "boolean"}, "require_po": {"type": "boolean"}, "require_ipc": {"type": "boolean"}, "weight_group": {}, "require_approval": {"type": "boolean"}}}, "require_plc_package": {"type": "boolean"}, "require_stage_gates": {"type": "boolean"}, "require_wbs_dictionary": {"type": "boolean"}, "initiation_plan_domains": {"type": "array", "items": {"type": "string", "maxLength": 4000}}, "require_initiation_plans": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/admin/settings/pmo/overview", "source": "settings registry project orchestration key (999715/999997)", "validation": {"required_keys": ["enabled"]}},
  {"key": "pmo_exports", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات تصدير مكتب إدارة المشاريع", "en": "PMO export settings screen", "route": "/admin/settings/data/pmo-export", "surface": "web"}, {"ar": "حوار التصدير في لوحة مكتب إدارة المشاريع", "en": "PMO dashboard export dialog", "route": "/pmo", "surface": "web"}], "description": "The PMO export rules (migrations 9630/99975): default format, PDF orientation, per-site row cap, bulk site limit, cover page, mail on bulk completion, and the PDF engine activation (enabled, admin-entered Chromium path, sandbox switch; test and clear from the same screen).", "editor": {"order": 100, "control": "json", "section": "data/pmo-export", "label_ar": "تصدير مكتب إدارة المشاريع", "label_en": "PMO export"}, "group_name": "pmo", "owner_door": "admin_save_pmo_export_settings", "schema": {"type": "object", "required": ["site_row_cap", "include_cover", "bulk_max_sites", "default_format", "notify_on_done", "pdf_no_sandbox", "pdf_orientation", "pdf_chromium_path", "pdf_engine_enabled"], "properties": {"site_row_cap": {"type": "integer"}, "include_cover": {"type": "boolean"}, "bulk_max_sites": {"type": "integer"}, "default_format": {"type": "string", "maxLength": 4000}, "notify_on_done": {"type": "boolean"}, "pdf_no_sandbox": {"type": "boolean"}, "pdf_orientation": {"type": "string", "maxLength": 4000}, "pdf_chromium_path": {}, "pdf_engine_enabled": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/admin/settings/data/pmo-export", "source": "settings registry pmo exports (9959): key seeded by migration 9630, declared with its seed default", "validation": {"required_keys": ["default_format", "pdf_orientation", "site_row_cap", "bulk_max_sites", "include_cover", "notify_on_done", "pdf_engine_enabled", "pdf_chromium_path", "pdf_no_sandbox"]}},
  {"key": "portal.access_expiry_alert_days", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "تخطيط تنبيه انتهاء الوصول", "en": "Access expiry reminder planning", "route": "contractors/gateway-automation", "surface": "api"}], "description": "Days before portal access expiry to alert; 0 disables the alert.", "editor": {"order": 60, "control": "number", "section": "contractors/gateway", "label_ar": "تنبيه انتهاء الوصول (أيام)", "label_en": "Access expiry alert (days)"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {"max": 90, "min": 0}},
  {"key": "portal.auto_freeze_on_po_close", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "دورة وصول البوابة", "en": "Portal access lifecycle", "route": "contractors/gateway-automation", "surface": "api"}], "description": "Freeze portal access automatically when the PO closes. OFF by default.", "editor": {"order": 30, "control": "toggle", "section": "contractors/gateway", "label_ar": "تجميد تلقائي عند إغلاق أمر الشراء", "label_en": "Auto-freeze on PO close"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {}},
  {"key": "portal.auto_revoke_when_no_active_po", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "دورة وصول البوابة", "en": "Portal access lifecycle", "route": "contractors/gateway-automation", "surface": "api"}], "description": "Revoke portal access automatically when no active PO remains. OFF by default.", "editor": {"order": 40, "control": "toggle", "section": "contractors/gateway", "label_ar": "إلغاء تلقائي بلا أمر شراء نشط", "label_en": "Auto-revoke with no active PO"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {}},
  {"key": "portal.enabled", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "أتمتة البوابة", "en": "Gateway automation emit + planning", "route": "contractors/gateway-automation", "surface": "api"}], "description": "Contractors/vendors gateway master switch. OFF until an admin activates it.", "editor": {"order": 10, "control": "toggle", "section": "contractors/gateway", "label_ar": "تفعيل البوابة", "label_en": "Gateway enabled"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {}},
  {"key": "portal.escalation_days_after_due", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "تخطيط تصعيد التأخر", "en": "Overdue escalation planning", "route": "contractors/gateway-automation", "surface": "api"}], "description": "Overdue days after which the reminder escalates to the PM.", "editor": {"order": 80, "control": "number", "section": "contractors/gateway", "label_ar": "تصعيد بعد الاستحقاق (أيام)", "label_en": "Escalation after due (days)"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {"max": 90, "min": 1}},
  {"key": "portal.rejection_requires_reason", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "حلقة الرفض", "en": "Rejection loop", "route": "contractors/gateway-automation", "surface": "api"}], "description": "A submission rejection must carry a reason and reopens a new version.", "editor": {"order": 90, "control": "toggle", "section": "contractors/gateway", "label_ar": "الرفض يتطلب سببًا", "label_en": "Rejection requires reason"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {}},
  {"key": "portal.reminder_days_before_due", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "تخطيط تذكير الاستحقاق", "en": "Due reminder planning", "route": "contractors/gateway-automation", "surface": "api"}], "description": "Days before an assignment due date to remind.", "editor": {"order": 70, "control": "number", "section": "contractors/gateway", "label_ar": "تذكير قبل الاستحقاق (أيام)", "label_en": "Reminder before due (days)"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {"max": 30, "min": 0}},
  {"key": "portal.require_gps_for_qc_photos", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "حارس قبول صور الجودة", "en": "QC photo acceptance guard", "route": "contractors/gateway-automation", "surface": "api"}], "description": "Require GPS coordinates on QC photos uploaded through the portal. OFF by default.", "editor": {"order": 50, "control": "toggle", "section": "contractors/gateway", "label_ar": "اشتراط GPS لصور الجودة", "label_en": "Require GPS for QC photos"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {}},
  {"key": "portal.sensitive_requires_qa", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "توجيه الحساس", "en": "Sensitive routing", "route": "contractors/gateway-automation", "surface": "api"}], "description": "Sensitive gateway work routes to QA_ASSURANCE instead of the specialization route.", "editor": {"order": 100, "control": "toggle", "section": "contractors/gateway", "label_ar": "الحساس إلى ضمان الجودة", "label_en": "Sensitive work to QA"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {}},
  {"key": "portal.unlock_trigger", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "قفل وفتح البوابة", "en": "Portal lock/unlock automation", "route": "contractors/gateway-automation", "surface": "api"}], "description": "What unlocks a locked portal account: manual, po_issued or ipc_paid.", "editor": {"order": 20, "control": "select", "section": "contractors/gateway", "label_ar": "محفز فتح القفل", "label_en": "Unlock trigger"}, "group_name": "contractors", "owner_door": "admin_save_setting", "schema": {"type": "string", "maxLength": 4000}, "scopes": ["global"], "screen": "/admin/settings/contractors/gateway", "source": "contractors gateway carrier 3 (999691)", "validation": {"enum": ["manual", "po_issued", "ipc_paid"]}},
  {"key": "projects.register_links", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "روابط سجلات المشاريع", "en": "Project register links", "route": "/projects", "surface": "web"}], "description": "Multi-project layer (migration 10602, m205). Links register records to projects by project identity; off means no new links and no removals.", "editor": {"order": 110, "control": "json", "section": "projects", "label_ar": "روابط سجلات المشاريع", "label_en": "Project register links"}, "group_name": "projects", "owner_door": "admin_set_project_register_links", "schema": {"type": "object", "required": ["enabled", "version", "notify_on_link", "show_on_mobile"], "properties": {"enabled": {"type": "boolean"}, "version": {"type": "integer"}, "notify_on_link": {"type": "boolean"}, "show_on_mobile": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/projects", "source": "committee policy links guard (99993): key seeded by 10602 before the settings registry, declared with its seed default", "validation": {"required_keys": ["enabled", "show_on_mobile", "notify_on_link", "version"]}},
  {"key": "qr.labels", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات ملصقات QR", "en": "QR labels settings screen", "route": "/admin/settings/registers/qr-labels", "surface": "web"}], "description": "QR labels (999685): switch (off by default), entity kinds, label size, name on the label, offline scan cache.", "editor": {"order": 118, "control": "json", "section": "registers/qr-labels", "label_ar": "ملصقات QR", "label_en": "QR labels"}, "group_name": "data", "owner_door": "admin_save_qr_labels", "schema": {"type": "object", "required": ["enabled", "version", "entities", "label_size", "include_name", "allow_offline_scan_cache"], "properties": {"enabled": {"type": "boolean"}, "version": {"type": "integer"}, "entities": {"type": "array", "items": {"type": "string", "maxLength": 4000}}, "label_size": {"type": "string", "maxLength": 4000}, "include_name": {"type": "boolean"}, "allow_offline_scan_cache": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/admin/settings/registers/qr-labels", "source": "qr labels (999685): key seeded and declared in the same carrier, after the 9639 settings registry", "validation": {"required_keys": ["version", "enabled", "entities", "label_size", "include_name", "allow_offline_scan_cache"]}},
  {"key": "security.external_gateway", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "إعدادات وصول الضيوف والبوابة الخارجية", "en": "Guest access and external gateway settings", "route": "/settings/guests", "surface": "web"}], "description": "Contractors/vendors gateway (12708): off by default; external identities bound to a contractors-register company, short signed invitations, MFA always required, external_assignments is the only isolation source.", "editor": {"order": 104, "control": "json", "section": "security/guests", "label_ar": "بوابة المقاولين والمورّدين", "label_en": "Contractors/vendors gateway"}, "group_name": "security", "owner_door": "external_gateway_set_setting", "schema": {"type": "object", "required": ["enabled", "invite_ttl_hours", "max_assignment_days", "default_assignment_days"], "properties": {"enabled": {"type": "boolean"}, "invite_ttl_hours": {"type": "integer"}, "max_assignment_days": {"type": "integer"}, "default_assignment_days": {"type": "integer"}}}, "scopes": ["global"], "screen": "/admin/settings/guests", "source": "external gateway registry guard (999681): key seeded by 12708 before the settings registry, declared with its complete seed default", "validation": {"required_keys": ["enabled", "invite_ttl_hours", "default_assignment_days", "max_assignment_days"]}},
  {"key": "share_links.allow_contacts", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "Allow contact details in public snapshots. Off by default.", "editor": {"order": 204, "control": "switch", "section": "dashboard/share-links", "label_ar": "السماح بجهات الاتصال في اللقطات العامة", "label_en": "Allow contacts in public snapshots"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "share_links.allow_prices", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "Allow prices/costs/custody/margins in public snapshots. Off by default.", "editor": {"order": 205, "control": "switch", "section": "dashboard/share-links", "label_ar": "السماح بالأسعار في اللقطات العامة", "label_en": "Allow prices in public snapshots"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "share_links.allowed_targets", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "Target kinds allowed for public share links.", "editor": {"order": 201, "control": "json", "section": "dashboard/share-links", "label_ar": "الأهداف العامة المسموحة", "label_en": "Allowed public targets"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "array", "items": {"type": "string", "maxLength": 4000}}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "share_links.expiry_warning_days", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "Warn the creator this many days before a public link expires.", "editor": {"order": 208, "control": "number", "section": "dashboard/share-links", "label_ar": "أيام التنبيه قبل الانتهاء", "label_en": "Expiry warning days"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "share_links.kill_switch", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "Kill switch: every public share link answers 403 while on.", "editor": {"order": 203, "control": "switch", "section": "dashboard/share-links", "label_ar": "مفتاح إيقاف المشاركة العامة", "label_en": "Public share kill switch"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "share_links.max_ttl_days", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "Longest life of a public share link in days.", "editor": {"order": 202, "control": "number", "section": "dashboard/share-links", "label_ar": "أقصى مدة للرابط العام بالأيام", "label_en": "Public link maximum days"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "share_links.passcode_required_sensitive", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "A sensitive public target requires a passcode.", "editor": {"order": 206, "control": "switch", "section": "dashboard/share-links", "label_ar": "رمز مرور للأهداف الحساسة", "label_en": "Passcode for sensitive targets"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "share_links.public_enabled", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "Public (no-sign-in) snapshot share links are enabled. Off by default.", "editor": {"order": 200, "control": "switch", "section": "dashboard/share-links", "label_ar": "روابط المشاركة العامة", "label_en": "Public share links"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "boolean"}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "share_links.rate_limit_per_min", "audit_policy": {"confirm": true, "step_up": false, "reason_required": true}, "consumers": [{"ar": "روابط المشاركة", "en": "Share links", "route": "/settings/dashboard", "surface": "web"}], "description": "Default public views per minute per IP and token.", "editor": {"order": 207, "control": "number", "section": "dashboard/share-links", "label_ar": "المشاهدات العامة في الدقيقة", "label_en": "Public views per minute"}, "group_name": "dashboard", "owner_door": "admin_save_share_links", "schema": {"type": "integer"}, "scopes": ["global"], "screen": "/admin/settings/dashboard", "source": "public share links (999686)", "validation": {}},
  {"key": "state_kinds.colours", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة إعدادات ألوان الحالات", "en": "State colours settings screen", "route": "/admin/settings/registers/state-colours", "surface": "web"}], "description": "State-kind colour overrides (99996): one colour per kind, or null for the shared default tone. The eight reconciled kinds default to null; the ten PMO kinds carry their named colours. Changed only through admin_save_state_kind_colours.", "editor": {"order": 100, "control": "json", "section": "registers/state-colours", "label_ar": "ألوان الحالات", "label_en": "State colours"}, "group_name": "registers", "owner_door": "admin_save_state_kind_colours", "schema": {"type": "object", "required": ["colours", "version"], "properties": {"colours": {"type": "object", "required": ["done", "late", "lock", "open", "neutral", "waiting", "pmo_late", "progress", "rejected", "pmo_at_risk", "pmo_on_track", "pmo_risk_low", "pmo_gate_kill", "pmo_gate_pass", "pmo_risk_high", "pmo_risk_medium", "pmo_risk_critical", "pmo_gate_conditional"], "properties": {"done": {}, "late": {}, "lock": {}, "open": {}, "neutral": {}, "waiting": {}, "pmo_late": {"type": "string", "maxLength": 4000}, "progress": {}, "rejected": {}, "pmo_at_risk": {"type": "string", "maxLength": 4000}, "pmo_on_track": {"type": "string", "maxLength": 4000}, "pmo_risk_low": {"type": "string", "maxLength": 4000}, "pmo_gate_kill": {"type": "string", "maxLength": 4000}, "pmo_gate_pass": {"type": "string", "maxLength": 4000}, "pmo_risk_high": {"type": "string", "maxLength": 4000}, "pmo_risk_medium": {"type": "string", "maxLength": 4000}, "pmo_risk_critical": {"type": "string", "maxLength": 4000}, "pmo_gate_conditional": {"type": "string", "maxLength": 4000}}}, "version": {"type": "integer"}}}, "scopes": ["global"], "screen": "/admin/settings/registers/state-colours", "source": "state kinds and colours (99996, renumbered from 10022): key seeded by this carrier, declared with its complete seed default", "validation": {"required_keys": ["version", "colours"]}},
  {"key": "steering.committee", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة اللجنة العليا", "en": "Steering committee screen", "route": "/steering-committee", "surface": "web"}], "description": "Steering committee global defaults (migration 12340): quorum, delegation, completeness, deadlines, automation and the Connect bridge; scoped overrides live in steering_committee_settings.", "editor": {"order": 100, "control": "json", "section": "steering", "label_ar": "اللجنة العليا", "label_en": "Steering committee"}, "group_name": "steering", "owner_door": "steering_settings_save", "schema": {"type": "object", "required": ["enabled", "version", "channels", "tie_break", "automation", "delegation", "quorum_min", "quorum_pct", "veto_roles", "chair_weight", "completeness", "meeting_mode", "on_undecided", "sign_minutes", "veto_enabled", "sign_decision", "sponsor_votes", "connect_bridge", "notify_members", "show_on_mobile", "veto_delegable", "allow_alternate", "assurance_floor", "assurance_level", "secretary_votes", "allow_delegation", "ack_deadline_days", "decision_due_days", "max_voting_rounds", "veto_override_pct", "condition_due_days", "require_pmo_review", "veto_requires_note", "effect_max_attempts", "escalate_after_days", "coi_structural_block", "effect_retry_minutes", "membership_warn_days", "reminder_days_before", "voting_deadline_days", "prevent_self_approval", "vice_chair_can_decide", "require_sponsor_review", "require_coi_declaration", "baseline_effect_required", "require_chair_for_quorum", "nonbinding_min_represented", "nonbinding_requires_quorum", "require_evidence_acceptance"], "properties": {"enabled": {"type": "boolean"}, "version": {"type": "integer"}, "channels": {"type": "object", "required": ["default"], "properties": {"default": {"type": "array", "items": {"type": "string", "maxLength": 4000}}}}, "tie_break": {"type": "string", "maxLength": 4000}, "automation": {"type": "object", "required": ["auto_notify", "auto_triage", "auto_escalate", "auto_follow_up", "auto_re_present", "auto_close_round", "auto_effect_retry", "auto_ack_escalation", "auto_close_decision", "auto_generate_tasks", "auto_baseline_effect", "auto_escalate_exception"], "properties": {"auto_notify": {"type": "boolean"}, "auto_triage": {"type": "boolean"}, "auto_escalate": {"type": "boolean"}, "auto_follow_up": {"type": "boolean"}, "auto_re_present": {"type": "boolean"}, "auto_close_round": {"type": "boolean"}, "auto_effect_retry": {"type": "boolean"}, "auto_ack_escalation": {"type": "boolean"}, "auto_close_decision": {"type": "boolean"}, "auto_generate_tasks": {"type": "boolean"}, "auto_baseline_effect": {"type": "boolean"}, "auto_escalate_exception": {"type": "boolean"}}}, "delegation": {"type": "object", "required": ["currency", "tolerance_pct", "pmo_max_amount", "pmo_max_schedule_days", "kinds_always_committee"], "properties": {"currency": {}, "tolerance_pct": {"type": "integer"}, "pmo_max_amount": {}, "pmo_max_schedule_days": {"type": "integer"}, "kinds_always_committee": {"type": "array", "items": {"type": "string", "maxLength": 4000}}}}, "quorum_min": {"type": "integer"}, "quorum_pct": {"type": "integer"}, "veto_roles": {"type": "array", "items": {"type": "string", "maxLength": 4000}}, "chair_weight": {"type": "integer"}, "completeness": {"type": "object", "required": ["risks", "options", "recommendation", "evidence_pinned", "deviation_summary"], "properties": {"risks": {"type": "boolean"}, "options": {"type": "boolean"}, "recommendation": {"type": "boolean"}, "evidence_pinned": {"type": "boolean"}, "deviation_summary": {"type": "boolean"}}}, "meeting_mode": {"type": "string", "maxLength": 4000}, "on_undecided": {"type": "string", "maxLength": 4000}, "sign_minutes": {"type": "boolean"}, "veto_enabled": {"type": "boolean"}, "sign_decision": {"type": "boolean"}, "sponsor_votes": {"type": "boolean"}, "connect_bridge": {"type": "object", "required": ["enabled", "alert_events", "alert_payload", "alert_channels", "invite_sponsor", "alert_retry_days", "default_provider", "invite_observers", "invite_presenter", "meeting_required", "minutes_as_evidence", "allow_formal_meeting", "decision_alert_enabled", "external_alert_enabled", "meeting_duration_minutes", "invite_alternates_delegates"], "properties": {"enabled": {"type": "boolean"}, "alert_events": {"type": "array", "items": {"type": "string", "maxLength": 4000}}, "alert_payload": {"type": "string", "maxLength": 4000}, "alert_channels": {"type": "array", "items": {"type": "string", "maxLength": 4000}}, "invite_sponsor": {"type": "boolean"}, "alert_retry_days": {"type": "integer"}, "default_provider": {"type": "string", "maxLength": 4000}, "invite_observers": {"type": "boolean"}, "invite_presenter": {"type": "boolean"}, "meeting_required": {"type": "boolean"}, "minutes_as_evidence": {"type": "boolean"}, "allow_formal_meeting": {"type": "boolean"}, "decision_alert_enabled": {"type": "boolean"}, "external_alert_enabled": {"type": "boolean"}, "meeting_duration_minutes": {"type": "integer"}, "invite_alternates_delegates": {"type": "boolean"}}}, "notify_members": {"type": "boolean"}, "show_on_mobile": {"type": "boolean"}, "veto_delegable": {"type": "boolean"}, "allow_alternate": {"type": "boolean"}, "assurance_floor": {"type": "integer"}, "assurance_level": {"type": "integer"}, "secretary_votes": {"type": "boolean"}, "allow_delegation": {"type": "boolean"}, "ack_deadline_days": {"type": "integer"}, "decision_due_days": {"type": "integer"}, "max_voting_rounds": {"type": "integer"}, "veto_override_pct": {}, "condition_due_days": {"type": "integer"}, "require_pmo_review": {"type": "boolean"}, "veto_requires_note": {"type": "boolean"}, "effect_max_attempts": {"type": "integer"}, "escalate_after_days": {"type": "integer"}, "coi_structural_block": {"type": "boolean"}, "effect_retry_minutes": {"type": "integer"}, "membership_warn_days": {"type": "integer"}, "reminder_days_before": {"type": "integer"}, "voting_deadline_days": {"type": "integer"}, "prevent_self_approval": {"type": "boolean"}, "vice_chair_can_decide": {"type": "boolean"}, "require_sponsor_review": {"type": "boolean"}, "require_coi_declaration": {"type": "boolean"}, "baseline_effect_required": {"type": "boolean"}, "require_chair_for_quorum": {"type": "boolean"}, "nonbinding_min_represented": {"type": "integer"}, "nonbinding_requires_quorum": {"type": "boolean"}, "require_evidence_acceptance": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/steering-committee", "source": "steering connect bridge guard (99991): key seeded by 12340 before the settings registry, declared with its seed default", "validation": {"required_keys": ["enabled", "quorum_pct", "quorum_min", "delegation", "automation", "connect_bridge", "version"]}},
  {"key": "steering.unification", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "شاشة اللجنة التوجيهية", "en": "Steering committee screen", "route": "/steering-committee", "surface": "web"}], "description": "Committee/decision unification (migration 12623, wave 5a): steering_* is the one actual reference; the nine legacy committee/decision tables mirror into it and native steering proposals/decisions/votes route back, both directions, no data or function lost.", "editor": {"order": 110, "control": "json", "section": "steering", "label_ar": "توحيد اللجان والقرارات", "label_en": "Committee and decision unification"}, "group_name": "steering", "owner_door": "steering_unification_settings_save", "schema": {"type": "object", "required": ["enabled", "version", "route_votes_to_plc22", "default_committee_code", "default_committee_name_ar", "default_committee_name_en", "mirror_legacy_to_steering", "mirror_steering_to_legacy", "route_votes_to_plc_decisions", "route_decisions_to_initiation", "route_decisions_to_pmo_register", "route_proposals_to_plc_decisions"], "properties": {"enabled": {"type": "boolean"}, "version": {"type": "integer"}, "route_votes_to_plc22": {"type": "boolean"}, "default_committee_code": {"type": "string", "maxLength": 4000}, "default_committee_name_ar": {"type": "string", "maxLength": 4000}, "default_committee_name_en": {"type": "string", "maxLength": 4000}, "mirror_legacy_to_steering": {"type": "boolean"}, "mirror_steering_to_legacy": {"type": "boolean"}, "route_votes_to_plc_decisions": {"type": "boolean"}, "route_decisions_to_initiation": {"type": "boolean"}, "route_decisions_to_pmo_register": {"type": "boolean"}, "route_proposals_to_plc_decisions": {"type": "boolean"}}}, "scopes": ["global"], "screen": "/steering-committee", "source": "steering unification registry guard (99970): key seeded by 12623 before the settings registry, declared with its seed default", "validation": {"required_keys": ["enabled", "version"]}},
  {"key": "warehouse.auto_pr", "audit_policy": {"confirm": true, "step_up": true, "reason_required": true}, "consumers": [{"ar": "المستودع", "en": "Warehouse", "route": "/warehouse", "surface": "web"}], "description": "Warehouse shortage to purchase request (12844): enable switch, procurement scope, draft value cap, finance role, per-item unit prices by item_code.", "editor": {"order": 844, "control": "json", "section": "registers/warehouse-auto-pr", "label_ar": "طلب شراء تلقائي من المستودع", "label_en": "Warehouse auto PR"}, "group_name": "registers", "owner_door": "admin_save_setting", "schema": {"type": "object", "required": ["scope", "enabled", "unit_prices", "finance_role", "max_value_per_draft"], "properties": {"scope": {"type": "string", "maxLength": 4000}, "enabled": {"type": "boolean"}, "unit_prices": {"type": "object", "required": [], "properties": {}}, "finance_role": {"type": "string", "maxLength": 4000}, "max_value_per_draft": {"type": "integer"}}}, "scopes": ["global"], "screen": "/admin/settings/registers", "source": "warehouse auto pr (12844)", "validation": {"required_keys": ["enabled", "scope", "max_value_per_draft", "finance_role"]}}
]$reg$::jsonb) v
 WHERE r.key = v.key
   AND (r.audit_policy, r.consumers, r.description, r.editor, r.group_name, r.owner_door, r.schema, r.scopes, r.screen, r.source, r.validation) IS DISTINCT FROM (v.audit_policy, v.consumers, v.description, v.editor, v.group_name, v.owner_door, v.schema, v.scopes, v.screen, v.source, v.validation);
