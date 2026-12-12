-- 3950_rules_catalogue: U-12 step 1, the Rules registry (read only). One list of every if-then rule store, so "what runs automatically" has one answer.
-- Mirror: db/sql/3950_rules_catalogue.sql (kept identical to apps/api/prisma/migrations/3950_rules_catalogue/migration.sql).
--   No table, no permission key, no setting key. Three read-only functions, SECURITY DEFINER, System Admin or a delegate with admin.settings only:
--   1. rules_catalogue(kind, q, limit, offset): one row per rule of the twelve stores: alert rules, link triggers, link fills, task sources, scenario task
--      rules, template task rules, contractor rules, warehouse item need rules, scope flags, phase gate rules, the notification policy and the company score
--      settings. Columns: kind, rule_key, titles, scope, enabled, last fire, last edit, who edited, the Settings page that edits it.
--   2. rules_catalogue_kinds(): one row per store with its totals (how many, how many on, last fire, last edit, editor page).
--   3. rules_fire_log(kind, ref, limit): the recent fires of one rule, for the two stores that keep a log (alert rules: alert_rule_fires; link triggers:
--      link_trigger_proposals). The shape is the same for both: (fired_at, detail).
-- Nothing is written, moved or renamed: every store keeps its own editor, audit and dry run. SAFE TO REPEAT.

CREATE OR REPLACE FUNCTION public.rules_all()
RETURNS TABLE (kind text, ref text, rule_key text, title_en text, title_ar text, scope text, enabled boolean, last_fired_at timestamptz, last_edited_at timestamptz, edited_by text, editor_path text, has_fire_log boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN QUERY
  SELECT 'alert_rule'::text, a.id::text, a.code, a.title_en, a.title_ar, a.kind, a.enabled,
         (SELECT max(f.fired_at) FROM public.alert_rule_fires f WHERE f.rule_id = a.id), a.updated_at,
         (SELECT u.display_name FROM public.users u WHERE u.id = a.updated_by), '/admin/settings/alerts/rules'::text, true
    FROM public.alert_rules a
  UNION ALL
  SELECT 'link_trigger', t.id::text, t.register_key || '.' || t.field_code || ' > ' || t.target_field,
         'When ' || t.register_key || '.' || t.source_field || ' changes, propose ' || t.target_field,
         NULL::text, t.register_key, t.enabled,
         (SELECT max(p.created_at) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id), t.updated_at,
         (SELECT u.display_name FROM public.users u WHERE u.id = t.created_by), '/admin/settings/alerts/triggers', true
    FROM public.link_triggers t
  UNION ALL
  SELECT 'link_fill', l.register_key || '.' || l.link_field || ' > ' || l.target_field,
         l.register_key || '.' || l.link_field || ' > ' || l.target_field,
         'Copy ' || l.source_field || ' into the empty ' || l.target_field, NULL::text, l.register_key, l.is_active,
         NULL::timestamptz, NULL::timestamptz, NULL::text, '/admin/settings/registers/columns', false
    FROM public.register_link_fills l
  UNION ALL
  SELECT 'task_source', s.register_key || '.' || s.task_code, s.register_key || '.' || s.task_code,
         'Task ' || s.task_code || ' takes its date from ' || s.date_field, NULL::text, s.register_key, s.is_active,
         NULL::timestamptz, NULL::timestamptz, NULL::text, '/admin/settings/registers/columns', false
    FROM public.register_task_sources s
  UNION ALL
  SELECT 'scenario_rule', r.id::text, r.task_code || ' / ' || coalesce(r.scenario::text, 'any') || ' / ' || r.rule,
         'Task ' || r.task_code || ': ' || r.rule || ' (' || r.reason || ')', NULL::text, 'workflow v' || w.version, r.is_active,
         NULL::timestamptz, coalesce(r.retired_at, r.created_at),
         (SELECT u.display_name FROM public.users u WHERE u.id = coalesce(r.retired_by, r.created_by)), '/admin/settings/sla/rules', false
    FROM public.scenario_task_rules r JOIN public.workflow_definitions w ON w.id = r.workflow_id
  UNION ALL
  SELECT 'template_task_rule', t.task_code, t.task_code, 'Template ' || t.mode || ' for task ' || t.task_code, NULL::text, 'templates', true,
         NULL::timestamptz, NULL::timestamptz, NULL::text, NULL::text, false
    FROM public.template_task_rules t
  UNION ALL
  SELECT 'contractor_rules', 'contractor_rules', 'contractor_rules', 'Contractor rules (certificate lead days, recipients, scopes)', NULL::text, 'contractors', true,
         NULL::timestamptz, c.updated_at, (SELECT u.display_name FROM public.users u WHERE u.id = c.updated_by), '/admin/settings/registers/contractors', false
    FROM public.contractor_rules c
  UNION ALL
  SELECT 'need_rule', n.id::text, i.item_code || ' / ' || n.need_unit, 'Item ' || i.item_code || ' is needed per ' || n.need_unit, NULL::text, 'warehouse', true,
         NULL::timestamptz, NULL::timestamptz, NULL::text, NULL::text, false
    FROM public.warehouse_item_need_rules n JOIN public.warehouse_items i ON i.id = n.item_id
  UNION ALL
  SELECT 'scope_flag', f.code, f.code, f.label_en, f.label_ar, 'site scope', f.is_active,
         NULL::timestamptz, f.updated_at, (SELECT u.display_name FROM public.users u WHERE u.id = f.updated_by), '/admin/settings/sla/scope-flags', false
    FROM public.scope_flags f
  UNION ALL
  SELECT 'phase_gate', g.id::text, 'v' || w.version || ' / ' || g.link_code || ' / ' || g.seq, g.name_en, g.name_ar, 'workflow v' || w.version, g.is_active,
         NULL::timestamptz, NULL::timestamptz, NULL::text, '/admin/settings/workflow/editor', false
    FROM public.phase_gate_rules g JOIN public.workflow_definitions w ON w.id = g.workflow_id
  UNION ALL
  SELECT 'notification_policy', 'notifications.policy', 'notifications.policy', 'Notification policy (who is told, when, how)', NULL::text, 'notifications', true,
         NULL::timestamptz, s.updated_at, NULL::text, '/admin/settings/alerts/policy', false
    FROM public.settings s WHERE s.key = 'notifications.policy'
  UNION ALL
  SELECT 'company_score', 'company_score', 'company_score', 'Company score settings (weights, ceilings, grace)', NULL::text, 'contractors', true,
         NULL::timestamptz, c.updated_at, (SELECT u.display_name FROM public.users u WHERE u.id = c.updated_by), '/admin/settings/registers/contractors', false
    FROM public.company_score_config c;
END $$;


-- One rules/automation engine: automation flows (#3471 automation_flows, the one execution registry; this catalogue is read-only) are a kind of this
-- registry, not a second catalogue. Guarded: before that carrier lands the kind is simply absent.
CREATE OR REPLACE FUNCTION public.rules_automation_flows()
RETURNS TABLE (kind text, ref text, rule_key text, title_en text, title_ar text, scope text, enabled boolean, last_fired_at timestamptz, last_edited_at timestamptz, edited_by text, editor_path text, has_fire_log boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF to_regclass('public.automation_flows') IS NULL THEN RETURN; END IF;
  RETURN QUERY EXECUTE $q$
    SELECT 'automation_flow'::text, f.id::text, f.code, f.name_en, f.name_ar,
           coalesce(f.trigger ->> 'kind', f.trigger ->> 'type', 'automation'), f.enabled,
           (SELECT max(x.fired_at) FROM public.automation_flow_fires x WHERE x.rule_id = f.id), f.updated_at,
           (SELECT u.display_name FROM public.users u WHERE u.id = f.updated_by),
           '/admin/settings/alerts/rules-registry'::text, true
      FROM public.automation_flows f$q$;
END $$;

CREATE OR REPLACE FUNCTION public.rules_catalogue(p_kind text DEFAULT NULL, p_q text DEFAULT NULL, p_limit integer DEFAULT 200, p_offset integer DEFAULT 0)
RETURNS TABLE (kind text, ref text, rule_key text, title_en text, title_ar text, scope text, enabled boolean, last_fired_at timestamptz, last_edited_at timestamptz, edited_by text, editor_path text, has_fire_log boolean, total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN p_limit := 200; END IF;
  IF p_offset IS NULL OR p_offset < 0 THEN p_offset := 0; END IF;
  RETURN QUERY
  SELECT a.kind, a.ref, a.rule_key, a.title_en, a.title_ar, a.scope, a.enabled, a.last_fired_at, a.last_edited_at, a.edited_by, a.editor_path, a.has_fire_log,
         count(*) OVER ()
    FROM (SELECT * FROM public.rules_all() UNION ALL SELECT * FROM public.rules_automation_flows()) a
   WHERE (p_kind IS NULL OR a.kind = p_kind)
     AND (p_q IS NULL OR btrim(p_q) = '' OR a.rule_key ILIKE '%' || btrim(p_q) || '%' OR a.title_en ILIKE '%' || btrim(p_q) || '%' OR a.scope ILIKE '%' || btrim(p_q) || '%')
   ORDER BY a.kind, a.rule_key, a.ref
   LIMIT p_limit OFFSET p_offset;
END $$;

CREATE OR REPLACE FUNCTION public.rules_catalogue_kinds()
RETURNS TABLE (kind text, total bigint, enabled_count bigint, last_fired_at timestamptz, last_edited_at timestamptz, editor_path text, has_fire_log boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN QUERY
  SELECT a.kind, count(*), count(*) FILTER (WHERE a.enabled), max(a.last_fired_at), max(a.last_edited_at), max(a.editor_path), bool_or(a.has_fire_log)
    FROM (SELECT * FROM public.rules_all() UNION ALL SELECT * FROM public.rules_automation_flows()) a GROUP BY a.kind ORDER BY a.kind;
END $$;

CREATE OR REPLACE FUNCTION public.rules_fire_log(p_kind text, p_ref uuid, p_limit integer DEFAULT 20)
RETURNS TABLE (fired_at timestamptz, detail text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN p_limit := 20; END IF;
  IF p_kind = 'alert_rule' THEN
    RETURN QUERY SELECT f.fired_at, f.period_key || ' / ' || f.target FROM public.alert_rule_fires f WHERE f.rule_id = p_ref ORDER BY f.fired_at DESC LIMIT p_limit;
  ELSIF p_kind = 'link_trigger' THEN
    RETURN QUERY SELECT p.created_at, p.status || ': ' || p.target_register || '.' || p.target_field FROM public.link_trigger_proposals p WHERE p.trigger_id = p_ref ORDER BY p.created_at DESC LIMIT p_limit;
  ELSIF p_kind = 'automation_flow' AND to_regclass('public.automation_flow_fires') IS NOT NULL THEN
    RETURN QUERY EXECUTE 'SELECT fired_at, period_key || '' / '' || target FROM public.automation_flow_fires WHERE rule_id = $1 ORDER BY fired_at DESC LIMIT $2' USING p_ref, p_limit;
  ELSE
    RAISE EXCEPTION 'this kind keeps no fire log' USING ERRCODE = 'check_violation';
  END IF;
END $$;

GRANT SELECT ON public.alert_rules, public.alert_rule_fires, public.link_triggers, public.link_trigger_proposals, public.register_link_fills, public.register_task_sources,
  public.scenario_task_rules, public.workflow_definitions, public.template_task_rules, public.contractor_rules, public.warehouse_item_need_rules, public.warehouse_items,
  public.scope_flags, public.phase_gate_rules, public.settings, public.company_score_config, public.users TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rules_all()', 'rules_automation_flows()', 'rules_catalogue(text,text,integer,integer)', 'rules_catalogue_kinds()', 'rules_fire_log(text,uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.rules_catalogue(text,text,integer,integer), public.rules_catalogue_kinds(), public.rules_fire_log(text,uuid,integer) TO pmis_app;
    REVOKE ALL ON FUNCTION public.rules_all() FROM pmis_app;
    REVOKE ALL ON FUNCTION public.rules_automation_flows() FROM pmis_app;
  END IF;
END $$;
