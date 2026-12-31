-- 202612312240_link14_automation_unification (LINK-14): one owner for each
-- automation job. Shadow mode first (definition step 9): this migration
-- converts every legacy rule into a locked system flow, seeds the missing
-- job_registry rows, adds the ticket escalation ladder, imports
-- pm.schedules into om_pm_plans, records shadow comparisons, and exposes
-- the unification report + switch door. Nothing legacy is switched off
-- until automation_unification_switch('on', reason) runs after the
-- compare window; the kill switch stops the unified engine at the one
-- emit door. automation_emit_event stays the only door and
-- automation_event_outbox the only queue (4297/999606); user transactions
-- only insert events, the event-bus job is the only drainer.
-- Mirror: db/sql/202612312240_link14_automation_unification.sql (identical).
SELECT set_config('app.region_ids', '*', true);

-- Settings: shadow first, compare 14 days, then switch (step 9).
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('automation.unification',
  jsonb_build_object('mode','shadow','compare_days',14,
    'shadow_started', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'kill_switch', false, 'integration_outbox_source','automation_bus'),
  'LINK-14 automation unification: shadow compare, then one owner per job.',
  NULL, now())
ON CONFLICT (key) DO UPDATE SET value =
  jsonb_build_object('mode','shadow','compare_days',14,
    'shadow_started', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'kill_switch', false, 'integration_outbox_source','automation_bus')
  || public.settings.value;

CREATE TABLE IF NOT EXISTS public.automation_shadow_compare (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurrence_key text NOT NULL,
  legacy_result jsonb NOT NULL DEFAULT '{}'::jsonb,
  unified_result jsonb NOT NULL DEFAULT '{}'::jsonb,
  matched boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (occurrence_key)
);
CREATE TABLE IF NOT EXISTS public.automation_system_flow_map (
  source_table text NOT NULL,
  source_id text NOT NULL,
  flow_id uuid NOT NULL REFERENCES public.automation_flows(id) ON DELETE CASCADE,
  locked boolean NOT NULL DEFAULT true,
  converted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_table, source_id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['automation_shadow_compare','automation_system_flow_map'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
        AND tablename=t AND policyname='rls_seed_write') THEN
      EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL '
        'TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, '
        'pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, '
        'pmis_identity_owner USING (public.app_is_seeding()) '
        'WITH CHECK (public.app_is_seeding())', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.automation_unification_setting()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value FROM public.settings
                    WHERE key = 'automation.unification'),
                  '{"mode":"shadow","kill_switch":false}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.automation_shadow_record(
  p_occurrence text, p_legacy jsonb, p_unified jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m boolean := coalesce(p_legacy,'{}'::jsonb) = coalesce(p_unified,'{}'::jsonb);
BEGIN
  -- grant-gate: signed actor or named job (event-bus drain) only.
  IF NOT (public.app_is_seeding() OR public.app_actor() IS NOT NULL
          OR public.app_ctx_get('job_name') IS NOT NULL) THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  INSERT INTO public.automation_shadow_compare
    (occurrence_key, legacy_result, unified_result, matched)
  VALUES (p_occurrence, coalesce(p_legacy,'{}'::jsonb),
          coalesce(p_unified,'{}'::jsonb), m)
  ON CONFLICT (occurrence_key) DO UPDATE
    SET legacy_result = EXCLUDED.legacy_result,
        unified_result = EXCLUDED.unified_result, matched = EXCLUDED.matched;
  RETURN m;
END $$;

-- Convert legacy rules to locked system flows (step 2). Flows stay
-- disabled in shadow; the switch enables them and disables the legacy
-- rows in the same transaction, so no rule ever runs twice or not at all.
CREATE OR REPLACE FUNCTION public.automation_unification_convert()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid; r record; fid uuid; n int := 0; src text;
BEGIN
  SELECT id INTO actor FROM public.users ORDER BY created_at LIMIT 1;
  IF actor IS NULL THEN
    RETURN jsonb_build_object('converted', 0, 'reason', 'no user yet');
  END IF;
  FOR src IN SELECT unnest(ARRAY['alert_rules','link_triggers',
      'register_link_fills','automation_link_rules']) LOOP
    CONTINUE WHEN to_regclass('public.' || src) IS NULL;
    FOR r IN EXECUTE format(
      'SELECT to_jsonb(x) AS j, coalesce(x.id::text, md5(to_jsonb(x)::text)) AS sid '
      'FROM public.%I x', src)
    LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.automation_system_flow_map m
        WHERE m.source_table = src AND m.source_id = r.sid);
      INSERT INTO public.automation_flows
        (code, name_en, name_ar, trigger, conditions, actions, enabled,
         created_by, updated_by)
      VALUES ('sys-' || replace(src,'_','-') || '-' ||
                substr(md5(src || ':' || r.sid), 1, 12),
        coalesce(r.j ->> 'title_en', r.j ->> 'name_en', src || ' rule'),
        coalesce(r.j ->> 'title_ar', r.j ->> 'name_ar', src || ' rule'),
        jsonb_build_object('kind','system','source_table',src,
          'source_id',r.sid,'legacy',r.j),
        NULL,
        CASE WHEN src = 'alert_rules' THEN jsonb_build_array(
          jsonb_build_object('type','notify','audience',r.j -> 'audience',
            'title_en',r.j ->> 'title_en','title_ar',r.j ->> 'title_ar',
            'body_en',r.j ->> 'body_en','body_ar',r.j ->> 'body_ar',
            'link',r.j ->> 'link'))
        ELSE '[]'::jsonb END,
        false, actor, actor)
      ON CONFLICT (code) DO NOTHING
      RETURNING id INTO fid;
      IF fid IS NULL THEN
        SELECT id INTO fid FROM public.automation_flows
         WHERE code = 'sys-' || replace(src,'_','-') || '-' ||
                      substr(md5(src || ':' || r.sid), 1, 12);
      END IF;
      INSERT INTO public.automation_system_flow_map (source_table, source_id, flow_id)
      VALUES (src, r.sid, fid) ON CONFLICT DO NOTHING;
      n := n + 1;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('converted', n,
    'mapped', (SELECT count(*) FROM public.automation_system_flow_map));
END $$;

-- Ticket escalation ladder (step 5): settings rows, one ladder beside
-- sla/approval/due_date in escalation_engine_tick.
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('escalation.ladders',
  '{"ladders":[{"key":"sla","job":"sla_escalation"},{"key":"approval","job":"approval_escalation"},{"key":"due_date","job":"task_due"},{"key":"ticket","job":"ticket_escalation","overdue_hours":24,"audience":"assignee_and_manager"}]}'::jsonb,
  'LINK-14 escalation ladders as settings rows, incl. the ticket ladder.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.escalation_ticket_ladder_tick()
RETURNS int LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0; t record; hours int;
BEGIN
  IF to_regclass('public.om_tickets') IS NULL THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='om_tickets'
        AND column_name IN ('due_at','sla_due_at','target_at')) THEN
    RETURN 0;
  END IF;
  SELECT coalesce((value -> 'ladders' -> 3 ->> 'overdue_hours')::int, 24)
    INTO hours FROM public.settings WHERE key = 'escalation.ladders';
  FOR t IN EXECUTE
    'SELECT id::text AS id, coalesce(due_at, sla_due_at, target_at) AS due '
    'FROM public.om_tickets WHERE status NOT IN (''closed'',''resolved'',''cancelled'') '
    'AND coalesce(due_at, sla_due_at, target_at) < now() - make_interval(hours => $1) '
    'LIMIT 200' USING coalesce(hours,24)
  LOOP
    IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
      PERFORM public.automation_emit_event('escalation', 'ticket_overdue',
        jsonb_build_object('ticket_id', t.id, 'due_at', t.due,
          'occurrence_key', 'ticket-overdue:' || t.id || ':' ||
            to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD')),
        'ticket-overdue:' || t.id);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- om_pm_plans is the PM owner (step 6): import pm.schedules idempotently.
CREATE OR REPLACE FUNCTION public.automation_pm_schedules_import()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s jsonb; n int := 0; code text;
BEGIN
  IF to_regclass('public.om_pm_plans') IS NULL THEN
    RETURN jsonb_build_object('imported', 0, 'reason', 'om_pm_plans absent');
  END IF;
  FOR s IN SELECT e FROM public.settings st,
      jsonb_array_elements(coalesce(st.value -> 'schedules','[]'::jsonb)) e
    WHERE st.key = 'pm.schedules'
  LOOP
    code := left('pm-' || coalesce(s ->> 'id', md5(s::text)), 64);
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.om_pm_plans p
      WHERE p.code = code AND p.removed_at IS NULL);
    INSERT INTO public.om_pm_plans
      (code, title_en, title_ar, site_id, trigger_kind, interval_days,
       next_due_at, status)
    VALUES (code,
      coalesce(s ->> 'name_en', 'Imported PM schedule'),
      s ->> 'name_ar',
      CASE WHEN (s ->> 'site_id') ~* '^[0-9a-f-]{36}$'
           THEN (s ->> 'site_id')::uuid END,
      'calendar',
      CASE WHEN s ->> 'unit' = 'month'
           THEN coalesce((s ->> 'every')::int,1) * 30
           ELSE coalesce((s ->> 'every')::int,1) * 7 END,
      CASE WHEN (s ->> 'next_due') ~ '^\d{4}-\d{2}-\d{2}'
           THEN (s ->> 'next_due')::date END,
      CASE WHEN coalesce((s ->> 'active')::boolean, true)
           THEN 'active' ELSE 'paused' END);
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('imported', n);
END $$;

-- job_registry missing rows (step 4): one registry, shared scheduler.
DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
      ('automation_event_bus','Automation event bus drain','تصريف ناقل أحداث الأتمتة','minutes'),
      ('automation_unification_shadow','Automation unification shadow compare','مقارنة ظل توحيد الأتمتة','daily'),
      ('escalation_engine','Escalation engine','محرك التصعيد','minutes'),
      ('ticket_escalation','Ticket escalation ladder','سلم تصعيد التذاكر','minutes'),
      ('link_triggers_run','Link triggers run','تشغيل محفزات الروابط','daily'),
      ('alert_rules_run','Alert rules run','تشغيل قواعد التنبيه','daily'),
      ('pm_schedules_import','PM schedules import','استيراد جداول الصيانة الوقائية','daily'),
      ('integration_outbox_dispatch','Integration outbox dispatch','إرسال صندوق تكامل ERP','minutes')
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- Report: one list evidence (acceptance) — owners, triggers, shadow state.
CREATE OR REPLACE FUNCTION public.automation_unification_report_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE legacy jsonb := '{}'::jsonb; src text; c bigint;
BEGIN
  -- grant-gate: System Admin screen/switch only.
  IF NOT public.app_is_seeding() THEN
    PERFORM public.calc_require_admin('admin.settings', false);
  END IF;
  FOREACH src IN ARRAY ARRAY['alert_rules','link_triggers',
      'register_link_fills','automation_link_rules'] LOOP
    IF to_regclass('public.' || src) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', src) INTO c;
      legacy := legacy || jsonb_build_object(src, c);
    END IF;
  END LOOP;
  RETURN jsonb_build_object(
    'setting', public.automation_unification_setting(),
    'emit_door', to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL,
    'outbox_rows', (SELECT count(*) FROM public.automation_event_outbox),
    'legacy_rules', legacy,
    'system_flows', (SELECT count(*) FROM public.automation_system_flow_map),
    'shadow_compared', (SELECT count(*) FROM public.automation_shadow_compare),
    'shadow_matched', (SELECT count(*) FROM public.automation_shadow_compare WHERE matched),
    'register_records_triggers', (SELECT count(*) FROM pg_trigger tr
      WHERE tr.tgrelid = 'public.register_records'::regclass
        AND NOT tr.tgisinternal),
    'custom_validate_triggers', (SELECT count(*) FROM pg_trigger tr
      WHERE tr.tgrelid = 'public.register_records'::regclass
        AND NOT tr.tgisinternal AND tr.tgname LIKE 'custom_validate%'),
    'legacy_emit_triggers', coalesce((SELECT jsonb_agg(tr.tgname)
      FROM pg_trigger tr WHERE NOT tr.tgisinternal
        AND tr.tgname IN ('site_hub_source_event_trg','reg_lifecycle_event_trg')),
      '[]'::jsonb),
    'job_registry_rows', CASE WHEN to_regclass('public.job_registry') IS NULL
      THEN 0 ELSE (SELECT count(*) FROM public.job_registry) END,
    'integration_outbox_source',
      public.automation_unification_setting() ->> 'integration_outbox_source');
END $$;

-- Switch (steps 1/2/8/9): after the compare window, enable locked system
-- flows, disable legacy rule rows, retire legacy emit triggers, and set
-- mode=on. Kill switch is a setting flip checked at the emit door.
CREATE OR REPLACE FUNCTION public.automation_unification_switch(
  p_mode text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb := public.automation_unification_setting(); src text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_mode NOT IN ('shadow','on','kill') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/mode','invalid','shadow, on or kill.')));
  END IF;
  IF p_mode = 'kill' THEN
    UPDATE public.settings SET value = value || '{"kill_switch":true}'::jsonb,
      updated_at = now() WHERE key = 'automation.unification';
    RETURN public.automation_unification_report_json();
  END IF;
  IF p_mode = 'on' THEN
    IF coalesce((cur ->> 'shadow_started')::timestamptz, now())
         + make_interval(days => coalesce((cur ->> 'compare_days')::int,14)) > now()
       AND EXISTS (SELECT 1 FROM public.automation_shadow_compare
                    WHERE NOT matched) THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('errors',
        public.reg_err_item('/mode','shadow_mismatch',
          'Shadow compare has mismatches inside the compare window.')));
    END IF;
    PERFORM public.automation_unification_convert();
    UPDATE public.automation_flows f SET enabled = true, updated_at = now()
      FROM public.automation_system_flow_map m WHERE m.flow_id = f.id;
    FOREACH src IN ARRAY ARRAY['alert_rules','link_triggers'] LOOP
      IF to_regclass('public.' || src) IS NOT NULL THEN
        EXECUTE format('UPDATE public.%I SET enabled = false WHERE enabled', src);
      END IF;
    END LOOP;
    IF to_regclass('public.register_link_fills') IS NOT NULL THEN
      UPDATE public.register_link_fills SET is_active = false WHERE is_active;
    END IF;
    DROP TRIGGER IF EXISTS site_hub_source_event_trg ON public.register_records;
    DROP TRIGGER IF EXISTS reg_lifecycle_event_trg ON public.register_records;
  END IF;
  UPDATE public.settings
     SET value = value || jsonb_build_object('mode', p_mode,
           'kill_switch', false), updated_at = now()
   WHERE key = 'automation.unification';
  RETURN public.automation_unification_report_json();
END $$;

-- Run conversion + PM import once at install (shadow: nothing switches).
SELECT public.automation_unification_convert();
SELECT public.automation_pm_schedules_import();

DO $$ DECLARE f text; r text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'automation_unification_report_json()',
    'automation_unification_convert()',
    'automation_unification_switch(text,text)',
    'automation_shadow_record(text,jsonb,jsonb)',
    'escalation_ticket_ladder_tick()',
    'automation_pm_schedules_import()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app','sham_definer','pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
