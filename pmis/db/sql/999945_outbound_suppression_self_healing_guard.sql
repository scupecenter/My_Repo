-- 999945_outbound_suppression_self_healing_guard (items 03 + AUTO-01,
-- carrier #4378): late binding for migration 12702.
-- Mirror: db/sql/999945_outbound_suppression_self_healing_guard.sql
-- (kept byte-identical).
-- 12702 replays before 612 (outbound_deliveries), 4038 (its channel
-- column), 9639 (settings_registry) and 151 (which recreates
-- data_reset_plan) in lexicographic migration order, so the outbound
-- enqueue-suppression trigger, the settings-registry declarations for
-- the two keys seeded by 12702 and the final data-reset classification
-- of its four tables are bound here, after all of those exist (the
-- 99991/99993 guard pattern). This guard defines no function or table
-- and no policy applies to PUBLIC, so the 9997 policy sweep and the
-- 9998 definer patch stay final. Additive. SAFE TO REPEAT.

-- Enqueue enforcement on the outbound queue: a delivery to a suppressed
-- recipient is blocked at insert, before the worker ever claims it.
DROP TRIGGER IF EXISTS z_outbound_suppression_guard ON public.outbound_deliveries;
CREATE TRIGGER z_outbound_suppression_guard BEFORE INSERT ON public.outbound_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.outbound_suppression_guard();

-- The self-healing tick stays a registered job even if 12702 was
-- applied before job_registry carried the row; cadence is one of the
-- three values the registry allows (1097), the tick interval itself is
-- the integrations.self_healing tick_minutes setting.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('connector_self_healing', 'Connector self-healing (OAuth refresh, DLQ, health, suppression expiry)',
   'الشفاء الذاتي للموصلات (تجديد OAuth، الرسائل الميتة، الصحة، انتهاء الحظر)', 'hourly', true)
ON CONFLICT (code) DO NOTHING;

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('outbound.suppression', 'integrations', 'object', '{"version":1,"enabled":true,"channels":{},"kinds":{"hard_bounce":true,"complaint":true,"dropped":true,"invalid_recipient":true,"blocked":true,"unsubscribed":true,"gone":true,"soft_bounce":true,"manual":true},"soft_threshold":3,"soft_window_days":30,"expiry_days":0,"notify_admins":true,"exempt_mandatory":true,"feedback_enabled":false,"feedback_rate_per_minute":120}'::jsonb, 'admin_save_suppression_settings', '/settings/integrations/outbound', 'Unified bounce/suppression policy for every outbound channel (12702). Changed only through admin_save_suppression_settings.', 'outbound suppression guard (999945): key seeded by 12702 before the settings registry, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"integrations/outbound","label_en":"Bounce and suppression","label_ar":"الارتداد والحظر","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/outbound","en":"Outbound settings screen","ar":"شاشة إعدادات الإرسال الصادر"}]'::jsonb),
  ('integrations.self_healing', 'integrations', 'object', '{"version":1,"enabled":true,"oauth_auto_refresh":true,"oauth_lead_minutes":30,"oauth_max_per_tick":20,"adaptive_backoff":true,"backoff_base_seconds":30,"backoff_max_seconds":3600,"backoff_max_attempts":8,"circuit_probe":true,"dlq_auto_replay":true,"dlq_max_per_tick":50,"health_alert":true,"health_degraded_threshold":10,"tick_minutes":5}'::jsonb, 'admin_save_suppression_settings', '/settings/integrations/outbound', 'Connector self-healing settings (12702): OAuth auto-refresh, adaptive backoff, DLQ replay, health alerts. Changed only through admin_save_suppression_settings.', 'connector self-healing guard (999945): key seeded by 12702 before the settings registry, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"integrations/outbound","label_en":"Connector self-healing","label_ar":"الشفاء الذاتي للموصلات","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/outbound","en":"Outbound settings screen","ar":"شاشة إعدادات الإرسال الصادر"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset: suppressions are organisation records (KEEP, with the
-- outbound destinations); feedback/health are journals (LOG). Patched
-- into the final plan here because 151 recreates it after 12702.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''mail_suppressions''' IN def) = 0 THEN
    IF position('''region_aliases''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: region_aliases anchor was not found';
    END IF;
    def := replace(def, '''region_aliases''',
      '''region_aliases'', ''mail_suppressions''');
  END IF;
  IF position('''outbound_suppressions''' IN def) = 0 THEN
    IF position('''outbound_destinations'', ' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: outbound_destinations anchor was not found';
    END IF;
    def := replace(def, '''outbound_destinations'', ',
      '''outbound_destinations'', ''outbound_suppressions'', ');
  END IF;
  IF position('''outbound_feedback_events''' IN def) = 0 THEN
    IF position('''mail_outbox'', ' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: mail_outbox anchor was not found';
    END IF;
    def := replace(def, '''mail_outbox'', ',
      '''mail_outbox'', ''outbound_feedback_events'', ''connector_health_events'', ');
  END IF;
  EXECUTE def;
END $$;

-- Reset-owner access on the four tables, for whichever reset roles this
-- install carries (12702 ran before the sham roles existed).
DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_suppressions','outbound_feedback_events','connector_health_events','mail_suppressions'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_reset', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING (true) WITH CHECK (true)', t || '_reset', t,
      (SELECT string_agg(quote_ident(x), ', ') FROM unnest(ARRAY['sham_reset_owner','pmis_reset_owner']) AS x JOIN pg_roles ON rolname = x));
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'outbound_suppression_guard_applied', 'setting', 'outbound.suppression',
        jsonb_build_object('guard', 999945),
        'Migration 999945: outbound enqueue-suppression trigger, settings-registry declarations and data-reset classification for 12702 bound after outbound_deliveries, the registry and the final reset plan exist.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'outbound_suppression_guard_applied');
