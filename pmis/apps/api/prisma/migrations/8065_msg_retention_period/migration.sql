-- 8065_msg_retention_period: GAP-7 of the MSG-1 umbrella (docs/plans/2026-12-02-msg1-integrated-communication.md),
-- stacked on M1 (8056_msg_open).
-- Mirror: db/sql/8065_msg_retention_period.sql (kept identical to prisma/migrations/8065_msg_retention_period/migration.sql).
--
-- Chat attachments follow message retention; the retention period is stated and editable in Settings > Connect >
-- Messaging (retention_days, default 365). Nothing is deleted automatically: the period is policy text and a stored
-- setting only (owner decision 2026-12-02: keep everything, no auto-delete). Additive: both functions keep their 8056
-- shape and gain the one key; CREATE OR REPLACE keeps the existing grants. No new table, permission key, role or grant.

CREATE OR REPLACE FUNCTION messaging_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  b  CONSTANT text[] := ARRAY['enabled','allow_edit','allow_delete','allow_forward','allow_record_links','show_read_state'];
  d  CONSTANT jsonb := '{"enabled": false, "allow_edit": true, "edit_window_minutes": 15, "allow_delete": true, "delete_window_minutes": 60,
    "allow_forward": true, "max_body_length": 5000, "max_attachments_per_message": 5, "max_attachment_size_mb": 25,
    "allowed_attachment_types": ["pdf","png","jpg","jpeg","webp","gif","docx","xlsx","pptx","csv","txt","zip"],
    "allow_record_links": true, "max_record_links": 5, "show_read_state": true, "recipient_id_display": "employee_id", "retention_days": 365}'::jsonb;
  k text; out jsonb := d;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'messaging.features';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY b LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['edit_window_minutes','delete_window_minutes','max_body_length','max_attachments_per_message','max_attachment_size_mb','max_record_links','retention_days'] LOOP
    IF jsonb_typeof(v -> k) = 'number' AND (v ->> k)::numeric BETWEEN 1 AND 100000 THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'allowed_attachment_types') = 'array'
     AND (SELECT count(*) FROM jsonb_array_elements_text(v -> 'allowed_attachment_types') e(x) WHERE x ~ '^[a-z0-9]{1,10}$')
         = jsonb_array_length(v -> 'allowed_attachment_types')
     AND jsonb_array_length(v -> 'allowed_attachment_types') BETWEEN 1 AND 40 THEN
    out := jsonb_set(out, ARRAY['allowed_attachment_types'], v -> 'allowed_attachment_types');
  END IF;
  IF v ->> 'recipient_id_display' IN ('employee_id', 'email') THEN out := jsonb_set(out, ARRAY['recipient_id_display'], to_jsonb(v ->> 'recipient_id_display')); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION admin_set_messaging_features(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; clean jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the messaging settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the messaging options as an object.'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','allow_edit','edit_window_minutes','allow_delete','delete_window_minutes','allow_forward',
        'max_body_length','max_attachments_per_message','max_attachment_size_mb','allowed_attachment_types',
        'allow_record_links','max_record_links','show_read_state','recipient_id_display','retention_days')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown messaging option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','allow_edit','allow_delete','allow_forward','allow_record_links','show_read_state'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['edit_window_minutes','delete_window_minutes','max_body_length','max_attachments_per_message','max_attachment_size_mb','max_record_links','retention_days'] LOOP
    IF p_value ? k AND (jsonb_typeof(p_value -> k) <> 'number' OR (p_value ->> k)::numeric NOT BETWEEN 1 AND 100000) THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is a positive number.'); END IF;
  END LOOP;
  IF p_value ? 'allowed_attachment_types'
     AND (jsonb_typeof(p_value -> 'allowed_attachment_types') <> 'array'
          OR jsonb_array_length(p_value -> 'allowed_attachment_types') NOT BETWEEN 1 AND 40
          OR (SELECT count(*) FROM jsonb_array_elements_text(p_value -> 'allowed_attachment_types') e(x) WHERE x ~ '^[a-z0-9]{1,10}$')
             <> jsonb_array_length(p_value -> 'allowed_attachment_types')) THEN
    PERFORM public.wfe_err1('/allowed_attachment_types', 'invalid', 'A list of lower-case file extensions, 1 to 40.');
  END IF;
  IF p_value ? 'recipient_id_display' AND p_value ->> 'recipient_id_display' NOT IN ('employee_id', 'email') THEN
    PERFORM public.wfe_err1('/recipient_id_display', 'invalid', 'employee_id or email.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('messaging.features', '{"enabled": false}'::jsonb,
    'M1 (8056): open internal messaging and its options. Changed only through admin_set_messaging_features.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'messaging.features' FOR UPDATE;
  cur := public.messaging_features_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.messaging_features();
  clean := before || p_value;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'messaging.features';
  PERFORM public.log_audit_write('messaging_features_update', 'setting', 'messaging.features', before, clean, btrim(p_reason));
  RETURN public.messaging_features_state();
END $$;
