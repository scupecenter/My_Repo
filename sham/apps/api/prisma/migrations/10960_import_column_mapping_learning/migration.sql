-- 10960_import_column_mapping_learning (2026-12-12): learned column mapping for the one import runner.
-- Mirror: db/sql/10960_import_column_mapping_learning.sql (kept byte-identical).
-- WHAT. Confirmed header->field mappings are learned per import profile (import_column_mappings) and suggested
-- back with a confidence from confirmation count, so the next file of the same profile maps itself. Settings
-- engines.import_learning: enabled off by default, min_confirmations, notify_on_learn off with empty central
-- channels, bilingual labels. Learning needs a System Admin with a reason; suggestions are read-only and
-- empty while disabled. Staging history feeds the same learn door when profiles confirm a mapping.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('engines.import_learning', '{"enabled":false,"min_confirmations":2,"notify_on_learn":false,"channels":[],"label_en":"Import column-mapping learning","label_ar":"تعلّم ربط أعمدة الاستيراد"}'::jsonb,
   '10960: import column-mapping learning, off by default.', now())
ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.import_column_mappings (
  profile_key text NOT NULL CHECK (profile_key ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  source_header_norm text NOT NULL CHECK (char_length(source_header_norm) BETWEEN 1 AND 200),
  source_header text NOT NULL CHECK (char_length(source_header) BETWEEN 1 AND 200),
  target_field text NOT NULL CHECK (target_field ~ '^[a-z][a-zA-Z0-9_.-]{0,119}$'),
  confirmations int NOT NULL DEFAULT 1 CHECK (confirmations >= 1),
  enabled boolean NOT NULL DEFAULT true,
  last_confirmed_by uuid, last_confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_key, source_header_norm));
ALTER TABLE public.import_column_mappings ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='import_column_mappings' AND policyname='import_column_mappings_door') THEN
    CREATE POLICY import_column_mappings_door ON public.import_column_mappings FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.import_mapping_norm(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT btrim(regexp_replace(lower(coalesce(p,'')), '[^a-z0-9\u0600-\u06FF]+', ' ', 'g'))
$$;
CREATE OR REPLACE FUNCTION public.import_learning_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled":false,"min_confirmations":2,"notify_on_learn":false,"channels":[]}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key='engines.import_learning'), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.import_mapping_learn(p_profile text, p_mappings jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.import_learning_cfg(); m jsonb; n int := 0;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF char_length(btrim(coalesce(p_reason,''))) < 3 OR jsonb_typeof(p_mappings) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/mappings','invalid','Mappings array and a reason of 3+ characters.')));
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail','Import column-mapping learning is off in Settings (engines.import_learning).'));
  END IF;
  FOR m IN SELECT value FROM jsonb_array_elements(p_mappings) LOOP
    INSERT INTO public.import_column_mappings (profile_key, source_header_norm, source_header, target_field, last_confirmed_by)
    VALUES (lower(btrim(p_profile)), public.import_mapping_norm(m ->> 'source_header'), btrim(m ->> 'source_header'),
            btrim(m ->> 'target_field'), public.app_actor())
    ON CONFLICT (profile_key, source_header_norm) DO UPDATE
      SET target_field = EXCLUDED.target_field, source_header = EXCLUDED.source_header,
          confirmations = public.import_column_mappings.confirmations + 1, enabled = true,
          last_confirmed_by = EXCLUDED.last_confirmed_by, last_confirmed_at = now();
    n := n + 1;
  END LOOP;
  PERFORM public.log_audit_write('import_mapping_learn','import_profile',p_profile, NULL,
    jsonb_build_object('learned',n), btrim(p_reason));
  RETURN jsonb_build_object('profile_key',p_profile,'learned',n,'settings',cfg,
    'notification', jsonb_build_object('event','import_mapping_learn','enabled',(cfg ->> 'notify_on_learn')::boolean,'channels',cfg -> 'channels'));
END $$;
CREATE OR REPLACE FUNCTION public.import_mapping_suggest(p_profile text, p_headers jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.import_learning_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('profile_key',p_profile,'settings',cfg,'items','[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('profile_key',p_profile,'settings',cfg,'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('source_header',h,'target_field',cm.target_field,
      'confirmations',cm.confirmations,'confidence',round(cm.confirmations::numeric/(cm.confirmations+1),3)) ORDER BY h)
    FROM jsonb_array_elements_text(coalesce(p_headers,'[]'::jsonb)) h
    JOIN public.import_column_mappings cm
      ON cm.profile_key = lower(btrim(p_profile)) AND cm.enabled
     AND cm.source_header_norm = public.import_mapping_norm(h)
     AND cm.confirmations >= greatest(1,(cfg ->> 'min_confirmations')::int)), '[]'::jsonb));
END $$;
ALTER TABLE public.import_column_mappings OWNER TO pmis_definer;
REVOKE ALL ON public.import_column_mappings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.import_column_mappings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['import_mapping_norm(text)','import_learning_cfg()','import_mapping_learn(text,jsonb,text)','import_mapping_suggest(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.import_mapping_norm(text), public.import_learning_cfg(), public.import_mapping_learn(text,jsonb,text), public.import_mapping_suggest(text,jsonb) TO pmis_app';
  END IF;
END $$;
