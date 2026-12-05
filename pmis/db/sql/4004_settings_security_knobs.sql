-- 4004_settings_security_knobs (door-wiring audit follow-up, owner decision 2026-12-04): two hardcoded security-adjacent constants
--   become guarded settings with their current values as defaults.
--   documents.export_link_days (7): how long a finished document export download lives (037 wrote now() + interval '7 days').
--   mail.address_send_per_hour (20): how many mails one person may send to arbitrary addresses per hour (054/066 wrote >= 20).
--   Both change only through their audited doors (admin.settings edit for all regions plus a reason; audit row settings_gap_update),
--   and the settings_guarded_keys triggers of 0072 keep direct writes out.

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('documents.export_link_days', '7', 'Days a finished document export download lives before its link stops working.', now()),
  ('mail.address_send_per_hour', '20', 'Mails one person may send to arbitrary addresses per hour (anti bulk-mail).', now())
ON CONFLICT (key) DO NOTHING;

-- The export download lifetime follows the setting.
-- doc_job_update is patched by its stored text (the literal 7 days becomes the limit); owner, grants and the rest of its body stay.
-- Order-independent: when another migration already replaced the literal (the other export-lifetime setting), this one leaves the function alone.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.doc_job_update(uuid, text, numeric, integer, bigint, text, text)'::regprocedure);
  IF position('documents.export_link_days' IN d) > 0 THEN RETURN; END IF;
  IF position('now() + interval ''7 days''' IN d) = 0 THEN RAISE NOTICE 'doc_job_update: the 7 days literal is already replaced by another migration, left alone'; RETURN; END IF;
  EXECUTE replace(d, 'now() + interval ''7 days''', 'now() + (coalesce((public.calc_setting(''documents.export_link_days'', ''7''::jsonb) #>> ''{}'')::int, 7) || '' days'')::interval');
END $$;

-- 1. documents.export_link_days (1..90).
CREATE OR REPLACE FUNCTION admin_set_export_link_days(p_days integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_days IS NULL OR p_days < 1 OR p_days > 90 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/days', 'out_of_range', 'From 1 to 90 days.')));
  END IF;
  before_ := public.calc_setting('documents.export_link_days', '7'::jsonb);
  UPDATE public.settings SET value = to_jsonb(p_days), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'documents.export_link_days';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'documents.export_link_days', jsonb_build_object('value', before_), jsonb_build_object('value', to_jsonb(p_days)), btrim(p_reason));
  RETURN jsonb_build_object('days', p_days);
END $$;

-- 2. mail.address_send_per_hour (1..1000).
CREATE OR REPLACE FUNCTION admin_set_address_send_cap(p_cap integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_ jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_cap IS NULL OR p_cap < 1 OR p_cap > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/cap', 'out_of_range', 'From 1 to 1000.')));
  END IF;
  before_ := public.calc_setting('mail.address_send_per_hour', '20'::jsonb);
  UPDATE public.settings SET value = to_jsonb(p_cap), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'mail.address_send_per_hour';
  PERFORM public.log_audit_write('settings_gap_update', 'setting', 'mail.address_send_per_hour', jsonb_build_object('value', before_), jsonb_build_object('value', to_jsonb(p_cap)), btrim(p_reason));
  RETURN jsonb_build_object('cap', p_cap);
END $$;

-- The per-sender cap of mail_send_to_address follows the setting (the rest of the function is unchanged from 0066).
CREATE OR REPLACE FUNCTION mail_send_to_address(p_kind text, p_to text, p_subject text, p_body text, p_dedup text DEFAULT NULL, p_sensitive boolean DEFAULT false)
  RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); cap int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'mail: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind LIKE 'security_alert%' OR p_kind LIKE 'integrity_head%' THEN RAISE EXCEPTION 'mail: kind % is reserved', p_kind USING ERRCODE = 'insufficient_privilege'; END IF;
  -- one person cannot use the server to mail arbitrary addresses in bulk
  cap := coalesce((public.log_setting('mail.address_send_per_hour', '20'::jsonb) #>> '{}')::int, 20);
  IF (SELECT count(*) FROM public.mail_outbox m WHERE m.created_by = a AND m.to_user_id IS NULL AND m.created_at > now() - interval '1 hour') >= cap THEN
    RAISE EXCEPTION 'mail: too many mails to addresses this hour' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.mail_enqueue_internal(p_kind, p_to, (SELECT u.id FROM public.users u WHERE u.email = lower(trim(p_to)) LIMIT 1), p_subject, p_body, p_dedup, p_sensitive,
    jsonb_build_object('via', 'api'));
END $$;

CREATE TRIGGER b_settings_knobs_guard BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key IN ('documents.export_link_days', 'mail.address_send_per_hour')) EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_knobs_guard_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key IN ('documents.export_link_days', 'mail.address_send_per_hour')
     OR NEW.key IN ('documents.export_link_days', 'mail.address_send_per_hour')) EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_knobs_guard_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key IN ('documents.export_link_days', 'mail.address_send_per_hour')) EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_set_export_link_days(integer, text)',
    'admin_set_address_send_cap(integer, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'admin_set_export_link_days(integer, text)',
      'admin_set_address_send_cap(integer, text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
