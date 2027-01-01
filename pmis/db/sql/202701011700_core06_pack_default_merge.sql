-- CORE-06 follow-up: activation pack apply/preview/undo merge the
-- registry default under the current value before the target patch, so
-- declared required fields are always present even when the stored
-- value predates them (ehs.ptw requires require_separation and
-- max_validity_days; a stored {enabled,rules} value failed
-- admin_save_setting validation with /value required). The original
-- 202701011000 migration is unchanged; this replaces its three
-- functions only.
SELECT set_config('app.region_ids','*',true);

CREATE OR REPLACE FUNCTION public.activation_pack_preview(p_pack text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE items jsonb; manual jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'key',i.setting_key,
      'current',(SELECT value FROM public.settings WHERE key=i.setting_key),
      'target',public.jsonb_deep_merge(
        CASE WHEN jsonb_typeof(coalesce((SELECT value FROM public.settings WHERE key=i.setting_key),'{}'::jsonb))='object'
             THEN public.jsonb_deep_merge(
               coalesce((SELECT default_value FROM public.settings_registry WHERE key=i.setting_key),'{}'::jsonb),
               coalesce((SELECT value FROM public.settings WHERE key=i.setting_key),'{}'::jsonb))
             WHEN jsonb_typeof(coalesce((SELECT default_value FROM public.settings_registry WHERE key=i.setting_key),'{}'::jsonb))='object'
             THEN (SELECT default_value FROM public.settings_registry WHERE key=i.setting_key)
             ELSE coalesce((SELECT value FROM public.settings WHERE key=i.setting_key),
                           (SELECT default_value FROM public.settings_registry WHERE key=i.setting_key),'{}'::jsonb) END,
        i.target_value),
      'registered',EXISTS (SELECT 1 FROM public.settings_registry WHERE key=i.setting_key),
      'check',public.setting_activation_check(i.setting_key)) ORDER BY i.sort_order),'[]'::jsonb)
    INTO items FROM public.activation_pack_items i WHERE i.pack_code=p_pack;
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.setting_key),'[]'::jsonb) INTO manual
    FROM public.activation_manual_keys m;
  RETURN jsonb_build_object('pack',p_pack,'items',items,'manual',manual,'coverage',public.activation_coverage_json());
END $$;

CREATE OR REPLACE FUNCTION public.activation_pack_apply(p_pack text,p_reason text,p_override_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE i record; prev jsonb:='{}'::jsonb; applied jsonb:='{}'::jsonb; skipped jsonb:='[]'::jsonb;
  chk jsonb; run_id uuid; cur jsonb; merged jsonb; owner text; deflt jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings',true);
  IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'activation pack: reason required' USING ERRCODE='check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.activation_packs WHERE code=p_pack AND is_active) THEN
    RAISE EXCEPTION 'activation pack: unknown pack' USING ERRCODE='check_violation'; END IF;
  FOR i IN SELECT * FROM public.activation_pack_items WHERE pack_code=p_pack ORDER BY sort_order LOOP
    SELECT owner_door, default_value INTO owner, deflt FROM public.settings_registry WHERE key=i.setting_key;
    IF NOT FOUND THEN
      skipped := skipped || jsonb_build_object('key',i.setting_key,'reason','not_registered'); CONTINUE;
    END IF;
    chk := public.setting_activation_check(i.setting_key);
    IF NOT (chk->>'ok')::boolean AND nullif(btrim(coalesce(p_override_reason,'')),'') IS NULL THEN
      RAISE EXCEPTION 'activation pack: % blocked by %',i.setting_key,chk->'unmet' USING ERRCODE='check_violation';
    END IF;
    SELECT value INTO cur FROM public.settings WHERE key=i.setting_key;
    prev := prev || jsonb_build_object(i.setting_key,coalesce(cur,'null'::jsonb));
    merged := public.jsonb_deep_merge(
      CASE WHEN jsonb_typeof(coalesce(cur,'{}'::jsonb))='object'
           THEN public.jsonb_deep_merge(coalesce(deflt,'{}'::jsonb), coalesce(cur,'{}'::jsonb))
           WHEN jsonb_typeof(coalesce(deflt,'{}'::jsonb))='object' THEN deflt
           ELSE coalesce(cur,deflt,'{}'::jsonb) END,
      i.target_value);
    PERFORM set_config('app.settings_owner_door',coalesce(owner,'admin_save_setting'),true);
    PERFORM public.admin_save_setting(i.setting_key,'global',NULL,NULL,NULL,merged,
      btrim(p_reason)||' [activation pack '||p_pack||']',NULL);
    PERFORM set_config('app.settings_owner_door','',true);
    applied := applied || jsonb_build_object(i.setting_key,merged);
  END LOOP;
  INSERT INTO public.activation_pack_runs (pack_code,action,previous_values,applied_values,reason,created_by)
    VALUES (p_pack,'apply',prev,applied,btrim(p_reason),public.app_actor()) RETURNING id INTO run_id;
  RETURN jsonb_build_object('run_id',run_id,'pack',p_pack,'applied',applied,'skipped',skipped);
END $$;

CREATE OR REPLACE FUNCTION public.activation_pack_undo(p_run uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.activation_pack_runs%ROWTYPE; k text; v jsonb; cur jsonb; undo_id uuid; owner text; deflt jsonb; restored jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings',true);
  IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'activation pack: reason required' USING ERRCODE='check_violation'; END IF;
  SELECT * INTO r FROM public.activation_pack_runs WHERE id=p_run AND action='apply' AND undone_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'activation pack: run not undoable' USING ERRCODE='check_violation'; END IF;
  FOR k,v IN SELECT key,value FROM jsonb_each(r.applied_values) LOOP
    SELECT value INTO cur FROM public.settings WHERE key=k;
    IF cur IS DISTINCT FROM v THEN
      RAISE EXCEPTION 'activation pack: % changed since apply; undo refused',k USING ERRCODE='check_violation';
    END IF;
  END LOOP;
  FOR k,v IN SELECT key,value FROM jsonb_each(r.previous_values) LOOP
    SELECT owner_door, default_value INTO owner, deflt FROM public.settings_registry WHERE key=k;
    PERFORM set_config('app.settings_owner_door',coalesce(owner,'admin_save_setting'),true);
    IF v='null'::jsonb THEN
      PERFORM public.admin_delete_setting(k,'global',NULL,NULL,NULL,btrim(p_reason)||' [activation pack undo]');
    ELSE
      restored := CASE WHEN jsonb_typeof(v)='object'
                       THEN public.jsonb_deep_merge(coalesce(deflt,'{}'::jsonb), v) ELSE v END;
      PERFORM public.admin_save_setting(k,'global',NULL,NULL,NULL,restored,btrim(p_reason)||' [activation pack undo]',NULL);
    END IF;
    PERFORM set_config('app.settings_owner_door','',true);
  END LOOP;
  UPDATE public.activation_pack_runs SET undone_at=now() WHERE id=p_run;
  INSERT INTO public.activation_pack_runs (pack_code,action,previous_values,applied_values,reason,created_by)
    VALUES (r.pack_code,'undo',r.applied_values,r.previous_values,btrim(p_reason),public.app_actor()) RETURNING id INTO undo_id;
  RETURN jsonb_build_object('run_id',undo_id,'undone_run',p_run,'restored',r.previous_values);
END $$;

DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['activation_coverage_json()','jsonb_deep_merge(jsonb,jsonb)',
    'setting_activation_check(text)','activation_pack_preview(text)',
    'activation_pack_apply(text,text,text)','activation_pack_undo(uuid,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer',f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I',f,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
