-- 202701021359_calls_registry_guard (carrier #4267): late binding for migration 8064.
-- Mirror: db/sql/202701021359_calls_registry_guard.sql (kept byte-identical).
-- 8064 replays before 9639 (settings registry) in lexicographic migration
-- order, so on a fresh install its guarded settings_registry insert for
-- calls.features is skipped and the key is seeded in settings without a
-- registry declaration (the completeness gate flags it). Declared here, after
-- the registry exists, with the 8064 seed default; no value change and an
-- admin-set value is untouched. This guard defines no function or table and
-- no policy applies to PUBLIC, so the 9997 policy sweep and the 9998 definer
-- patch stay final.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('calls.features', 'connect', 'object', '{"enabled": false}'::jsonb, 'admin_save_setting', '/settings/connect/calls', 'Voice, video and group calls in Connect over LiveKit (migration 8064). Off by default.',
   'calls registry guard (99954): key seeded by 8064 before the settings registry, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"connect/calls","label_en":"Calls","label_ar":"المكالمات","order":113}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/connect/calls","en":"Calls settings screen","ar":"شاشة إعدادات المكالمات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'calls_registry_guard_applied', 'setting', 'calls.features',
        jsonb_build_object('guard', 99954),
        'Migration 99954: settings-registry declaration for the 8064 calls.features key bound after the registry exists.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'calls_registry_guard_applied');

-- Activation gate at every write door: calls.features cannot be enabled
-- without a fresh successful test of the current server, and changing the
-- server/mode/secret while enabled disables calls atomically until retested.
CREATE OR REPLACE FUNCTION public.calls_activation_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls_config%ROWTYPE;
BEGIN
  IF NEW.key = 'calls.features' AND coalesce((NEW.value ->> 'enabled')::boolean, false) THEN
    SELECT * INTO c FROM public.connect_calls_config WHERE id = 1;
    IF c.id IS NULL OR c.last_test_ok IS DISTINCT FROM true OR c.last_test_at IS NULL
       OR c.last_test_at < now() - interval '10 minutes' THEN
      RAISE EXCEPTION 'test the call server connection successfully before enabling calls' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS calls_activation_gate ON public.settings;
CREATE TRIGGER calls_activation_gate BEFORE INSERT OR UPDATE OF value ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.calls_activation_gate();
CREATE OR REPLACE FUNCTION public.calls_config_change_disables() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.mode IS DISTINCT FROM OLD.mode OR NEW.url IS DISTINCT FROM OLD.url
     OR NEW.api_key IS DISTINCT FROM OLD.api_key OR NEW.secret_enc IS DISTINCT FROM OLD.secret_enc THEN
    UPDATE public.settings
       SET value = jsonb_set(coalesce(value, '{}'::jsonb), ARRAY['enabled'], 'false'::jsonb), updated_at = now()
     WHERE key = 'calls.features' AND coalesce((value ->> 'enabled')::boolean, false);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS calls_config_change_disables ON public.connect_calls_config;
CREATE TRIGGER calls_config_change_disables AFTER UPDATE ON public.connect_calls_config
  FOR EACH ROW EXECUTE FUNCTION public.calls_config_change_disables();
