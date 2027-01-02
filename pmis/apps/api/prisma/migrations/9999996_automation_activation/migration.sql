-- 9999996_automation_activation (AUTO-18, carrier #4521): one activation
-- action instead of five separate switches. automation_activation_status()
-- lists every prerequisite as {key, ok, page, fix} plus queue depth, oldest
-- pending age, last processed time and the over-15-minutes alert flag.
-- admin_automation_activate(level, reason) sets the orchestration switches
-- and the automation_event_bus job (minutes cadence, the registry
-- check value; the bus tick itself drains every minute) in one audited
-- transaction for levels notify_only / assist / full; level 'off' restores
-- the exact prior orchestration + job values saved at first activation.
-- Number 9999996 verified free in migration-reservations.md and the
-- #4051/#4414/#4521 trees on 2026-12-28 (9999990 #4521, 9999995 #4414,
-- 9999997 #4051, 9999998 #4525).
-- Mirror: prisma/migrations/9999996_automation_activation/migration.sql
-- (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('automation.activation_level', '{"level": "off"}'::jsonb,
   'Automation activation level set by admin_automation_activate: off, notify_only, assist or full.', now()),
  ('automation.activation_prior', '{}'::jsonb,
   'Prior orchestration and event-bus job values saved at first activation, restored on deactivate.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.automation_activation_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  orch jsonb := coalesce((SELECT value FROM public.settings WHERE key = 'automation.orchestration'), '{}'::jsonb);
  lvl text := coalesce((SELECT value ->> 'level' FROM public.settings WHERE key = 'automation.activation_level'), 'off');
  job_on boolean := coalesce((SELECT is_active FROM public.job_registry WHERE code = 'automation_event_bus'), false);
  pending_n bigint; dead_n bigint; oldest timestamptz; last_done timestamptz;
  page text := '/settings/automation-flows';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT count(*) FILTER (WHERE status = 'pending'),
         count(*) FILTER (WHERE status = 'dead'),
         min(created_at) FILTER (WHERE status = 'pending'),
         max(processed_at)
    INTO pending_n, dead_n, oldest, last_done
    FROM public.automation_event_outbox;
  RETURN jsonb_build_object(
    'level', lvl,
    'prerequisites', jsonb_build_array(
      jsonb_build_object('key', 'orchestration_enabled', 'ok', coalesce((orch ->> 'enabled')::boolean, false),
        'page', page, 'fix', 'Activate a level, or switch the orchestration master on.'),
      jsonb_build_object('key', 'event_intake', 'ok', coalesce((orch ->> 'event_intake')::boolean, false),
        'page', page, 'fix', 'Activate a level, or switch event intake on.'),
      jsonb_build_object('key', 'outbox', 'ok', coalesce((orch ->> 'outbox')::boolean, false),
        'page', page, 'fix', 'Activate a level, or switch the outbox on.'),
      jsonb_build_object('key', 'event_bus_job', 'ok', job_on,
        'page', '/settings/job-registry', 'fix', 'Activate a level, or switch the automation_event_bus job on.'),
      jsonb_build_object('key', 'action_types', 'ok',
        coalesce((orch ->> 'assign')::boolean, false) OR coalesce((orch ->> 'transition')::boolean, false)
        OR coalesce((orch ->> 'create')::boolean, false) OR coalesce((orch ->> 'fill')::boolean, false)
        OR coalesce((orch ->> 'comment')::boolean, false) OR coalesce((orch ->> 'escalate')::boolean, false)
        OR coalesce((orch ->> 'email')::boolean, false) OR coalesce((orch ->> 'webhook')::boolean, false),
        'page', page, 'fix', 'Activate a level, or switch at least one action type on.')),
    'queue', jsonb_build_object(
      'pending', pending_n, 'dead', dead_n,
      'oldest_pending_at', oldest,
      'oldest_pending_seconds', CASE WHEN oldest IS NULL THEN NULL
        ELSE floor(extract(epoch FROM (now() - oldest)))::bigint END,
      'last_processed_at', last_done,
      'alert_oldest_over_15m', oldest IS NOT NULL AND oldest < now() - interval '15 minutes'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_automation_activate(p_level text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  orch jsonb; prior jsonb; switches jsonb; job_row record;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin activates automation.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_level NOT IN ('off', 'notify_only', 'assist', 'full') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/level', 'code', 'invalid',
        'message', 'level is off, notify_only, assist or full.'))));
  END IF;
  SELECT value INTO orch FROM public.settings WHERE key = 'automation.orchestration' FOR UPDATE;
  orch := coalesce(orch, '{}'::jsonb);
  SELECT value INTO prior FROM public.settings WHERE key = 'automation.activation_prior' FOR UPDATE;
  prior := coalesce(prior, '{}'::jsonb);
  SELECT is_active, cadence INTO job_row FROM public.job_registry WHERE code = 'automation_event_bus' FOR UPDATE;

  IF p_level = 'off' THEN
    -- Reversible: restore the exact prior values, or all-off when none saved.
    switches := coalesce(prior -> 'orchestration',
      '{"enabled":false,"assign":false,"transition":false,"create":false,"fill":false,"comment":false,"escalate":false,"email":false,"webhook":false,"event_intake":false,"outbox":false}'::jsonb);
    UPDATE public.settings SET value = orch || switches
      || jsonb_build_object('version', coalesce((orch ->> 'version')::int, 0) + 1), updated_at = now()
     WHERE key = 'automation.orchestration';
    UPDATE public.job_registry
       SET is_active = coalesce((prior -> 'job' ->> 'is_active')::boolean, false),
           cadence = coalesce(prior -> 'job' ->> 'cadence', 'hourly')
     WHERE code = 'automation_event_bus';
    UPDATE public.settings SET value = '{}'::jsonb, updated_at = now()
     WHERE key = 'automation.activation_prior';
  ELSE
    -- Save the prior state once, at the first activation from off.
    IF prior = '{}'::jsonb THEN
      prior := jsonb_build_object(
        'orchestration', jsonb_build_object(
          'enabled', coalesce((orch ->> 'enabled')::boolean, false),
          'assign', coalesce((orch ->> 'assign')::boolean, false),
          'transition', coalesce((orch ->> 'transition')::boolean, false),
          'create', coalesce((orch ->> 'create')::boolean, false),
          'fill', coalesce((orch ->> 'fill')::boolean, false),
          'comment', coalesce((orch ->> 'comment')::boolean, false),
          'escalate', coalesce((orch ->> 'escalate')::boolean, false),
          'email', coalesce((orch ->> 'email')::boolean, false),
          'webhook', coalesce((orch ->> 'webhook')::boolean, false),
          'event_intake', coalesce((orch ->> 'event_intake')::boolean, false),
          'outbox', coalesce((orch ->> 'outbox')::boolean, false)),
        'job', jsonb_build_object('is_active', coalesce(job_row.is_active, false),
                                  'cadence', coalesce(job_row.cadence, 'hourly')));
      UPDATE public.settings SET value = prior, updated_at = now()
       WHERE key = 'automation.activation_prior';
    END IF;
    switches := CASE p_level
      WHEN 'notify_only' THEN '{"enabled":true,"event_intake":true,"outbox":true,"comment":true,"escalate":true,"email":true,"assign":false,"transition":false,"create":false,"fill":false,"webhook":false}'::jsonb
      WHEN 'assist' THEN '{"enabled":true,"event_intake":true,"outbox":true,"comment":true,"escalate":true,"email":true,"assign":true,"fill":true,"transition":false,"create":false,"webhook":false}'::jsonb
      ELSE '{"enabled":true,"event_intake":true,"outbox":true,"comment":true,"escalate":true,"email":true,"assign":true,"fill":true,"transition":true,"create":true,"webhook":true}'::jsonb
    END;
    UPDATE public.settings SET value = orch || switches
      || jsonb_build_object('version', coalesce((orch ->> 'version')::int, 0) + 1), updated_at = now()
     WHERE key = 'automation.orchestration';
    -- The bus follows event_intake && outbox at a minute cadence.
    UPDATE public.job_registry SET is_active = true, cadence = 'minutes'
     WHERE code = 'automation_event_bus';
  END IF;

  UPDATE public.settings SET value = jsonb_build_object('level', p_level), updated_at = now()
   WHERE key = 'automation.activation_level';
  PERFORM public.log_audit_write('automation_activation', 'setting', 'automation.activation_level',
    jsonb_build_object('orchestration', orch), jsonb_build_object('level', p_level), btrim(p_reason));
  RETURN public.automation_activation_status();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_activation_status()', 'admin_automation_activate(text,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, UPDATE ON public.settings, public.job_registry, public.automation_event_outbox TO sham_definer;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('automation.activation_level', 'automation', 'object', '{"level": "off"}'::jsonb, 'admin_automation_activate', '/settings/automation-flows', 'Automation activation level (AUTO-18): off, notify_only, assist or full, set in one audited action.', 'automation activation (9999996): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["level"]}'::jsonb, '{"control":"json","section":"automation","label_en":"Automation activation level","label_ar":"مستوى تفعيل الأتمتة","order":97}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/automation-flows","en":"Automation centre activation","ar":"تفعيل مركز الأتمتة"}]'::jsonb),
  ('automation.activation_prior', 'automation', 'object', '{}'::jsonb, 'admin_automation_activate', '/settings/automation-flows', 'Prior orchestration and event-bus job values saved at first activation, restored on deactivate (AUTO-18).', 'automation activation (9999996): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"automation","label_en":"Automation activation prior state","label_ar":"حالة ما قبل تفعيل الأتمتة","order":98}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/automation-flows","en":"Automation centre activation","ar":"تفعيل مركز الأتمتة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
