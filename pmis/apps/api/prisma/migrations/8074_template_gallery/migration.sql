-- 8074_template_gallery (FT-40): the template gallery — organization-shared starter record templates, next to the personal ones (0741).
-- Mirror: db/sql/8074_template_gallery.sql (kept identical to prisma/migrations/8074_template_gallery/migration.sql).
--   A gallery entry is a named starter for one register: titles and a description in English and Arabic, the register key, an optional record type and
--   the plain field values (text, number, list, yes/no — the same shape a personal record template keeps). Using an entry only fills a new-record form;
--   the normal create still checks every right, field rule and value, and nothing is saved until the person submits.
--   One settings row `templates.gallery` (no new table): at most 60 entries, codes unique, values at most 20 KB each. Read by every signed-in user
--   (disabled entries only for who may edit); changed only through admin_set_templates_gallery (System Admin or an all-regions settings delegate,
--   reason, step-up, If-Match, audited templates_gallery_update). Additive and safe to repeat.

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('templates.gallery', '{"entries": []}'::jsonb, 'FT-40 (8074): the template gallery of shared starter record templates. Changed only through admin_set_templates_gallery.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION tpl_gallery_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"entries": []}'::jsonb;
  out jsonb := '[]'::jsonb; e jsonb; bad text; k text; codes text[] := ARRAY[]::text[];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The gallery settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key WHERE key NOT IN ('entries');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'entries') <> 'array' OR jsonb_array_length(p -> 'entries') > 60 THEN
    IF p_strict THEN PERFORM public.wfe_err1('/entries', 'invalid', 'The gallery is a list of at most 60 entries.');
    ELSE RETURN d; END IF;
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p -> 'entries') LOOP
    IF jsonb_typeof(e) <> 'object' THEN
      IF p_strict THEN PERFORM public.wfe_err1('/entries', 'invalid', 'Each entry is an object.'); END IF;
      CONTINUE;
    END IF;
    IF p_strict THEN
      SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(e) key
       WHERE key NOT IN ('code', 'title_en', 'title_ar', 'desc_en', 'desc_ar', 'register_key', 'record_type', 'data', 'enabled');
      IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/entries', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
    END IF;
    k := btrim(coalesce(e ->> 'code', ''));
    IF k !~ '^[a-z][a-z0-9_]{0,39}$' OR k = ANY (codes) THEN
      IF p_strict THEN PERFORM public.wfe_err1('/entries/code', 'invalid', 'Each entry code is small letters, digits and _, at most 40 characters, once.'); END IF;
      CONTINUE;
    END IF;
    IF char_length(btrim(coalesce(e ->> 'title_en', ''))) NOT BETWEEN 1 AND 60 OR char_length(btrim(coalesce(e ->> 'title_ar', ''))) NOT BETWEEN 1 AND 60 THEN
      IF p_strict THEN PERFORM public.wfe_err1('/entries/title_en', 'invalid', 'Each entry has a title in English and in Arabic of 1 to 60 characters.'); END IF;
      CONTINUE;
    END IF;
    IF char_length(coalesce(e ->> 'desc_en', '')) > 300 OR char_length(coalesce(e ->> 'desc_ar', '')) > 300 THEN
      IF p_strict THEN PERFORM public.wfe_err1('/entries/desc_en', 'invalid', 'A description has at most 300 characters.'); END IF;
      CONTINUE;
    END IF;
    IF coalesce(e ->> 'register_key', '') !~ '^[a-z][a-z0-9_-]{0,80}$'
       OR (p_strict AND NOT EXISTS (SELECT 1 FROM public.register_definitions r WHERE r.register_key = e ->> 'register_key')) THEN
      IF p_strict THEN PERFORM public.wfe_err1('/entries/register_key', 'invalid', 'Each entry names an existing register.'); END IF;
      CONTINUE;
    END IF;
    IF e ? 'record_type' AND jsonb_typeof(e -> 'record_type') <> 'null' AND coalesce(e ->> 'record_type', '') !~ '^[a-z][a-z0-9_-]{0,80}$' THEN
      IF p_strict THEN PERFORM public.wfe_err1('/entries/record_type', 'invalid', 'The record type is small letters, digits, - or _.'); END IF;
      CONTINUE;
    END IF;
    IF e -> 'data' IS NULL OR jsonb_typeof(e -> 'data') <> 'object' OR pg_column_size(e -> 'data') > 20480 THEN
      IF p_strict THEN PERFORM public.wfe_err1('/entries/data', 'invalid', 'The values must be an object of at most 20 KB.'); END IF;
      CONTINUE;
    END IF;
    codes := codes || k;
    out := out || jsonb_build_array(jsonb_build_object(
      'code', k,
      'title_en', btrim(e ->> 'title_en'), 'title_ar', btrim(e ->> 'title_ar'),
      'desc_en', btrim(coalesce(e ->> 'desc_en', '')), 'desc_ar', btrim(coalesce(e ->> 'desc_ar', '')),
      'register_key', e ->> 'register_key',
      'record_type', CASE WHEN jsonb_typeof(e -> 'record_type') = 'string' THEN e ->> 'record_type' END,
      'data', e -> 'data',
      'enabled', coalesce((e ->> 'enabled')::boolean, true)));
  END LOOP;
  RETURN jsonb_build_object('entries', out);
END $$;

CREATE OR REPLACE FUNCTION tpl_gallery_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; adm boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  v := public.tpl_gallery_normalize((SELECT s.value FROM public.settings s WHERE s.key = 'templates.gallery'), false);
  adm := public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL;
  RETURN jsonb_build_object(
    'entries', CASE WHEN adm THEN v -> 'entries' ELSE coalesce((SELECT jsonb_agg(e) FROM jsonb_array_elements(v -> 'entries') e WHERE (e ->> 'enabled')::boolean), '[]'::jsonb) END,
    'version', public.settings_etag('templates.gallery'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'templates.gallery'),
    'can_edit', adm);
END $$;

CREATE OR REPLACE FUNCTION admin_set_tpl_gallery(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.tpl_gallery_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('templates.gallery', '{"entries": []}'::jsonb, 'FT-40 (8074): the template gallery of shared starter record templates. Changed only through admin_set_templates_gallery.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'templates.gallery' FOR UPDATE;
  cur := public.tpl_gallery_normalize((SELECT s.value FROM public.settings s WHERE s.key = 'templates.gallery'), false);
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('templates.gallery') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the gallery settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'templates.gallery';
  res := public.tpl_gallery_state();
  PERFORM public.log_audit_write('templates_gallery_update', 'setting', 'templates.gallery', cur, public.tpl_gallery_normalize((SELECT s.value FROM public.settings s WHERE s.key = 'templates.gallery'), false), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['tpl_gallery_normalize(jsonb,boolean)', 'tpl_gallery_state()', 'admin_set_tpl_gallery(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION tpl_gallery_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_tpl_gallery(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

GRANT INSERT, UPDATE ON public.settings TO pmis_definer;

DROP TRIGGER IF EXISTS settings_guarded_templates_gallery_ins ON public.settings;
CREATE TRIGGER settings_guarded_templates_gallery_ins BEFORE INSERT ON public.settings
  FOR EACH ROW WHEN (NEW.key = 'templates.gallery') EXECUTE FUNCTION settings_guarded_keys();
DROP TRIGGER IF EXISTS settings_guarded_templates_gallery_upd ON public.settings;
CREATE TRIGGER settings_guarded_templates_gallery_upd BEFORE UPDATE ON public.settings
  FOR EACH ROW WHEN (OLD.key = 'templates.gallery' OR NEW.key = 'templates.gallery') EXECUTE FUNCTION settings_guarded_keys();
DROP TRIGGER IF EXISTS settings_guarded_templates_gallery_del ON public.settings;
CREATE TRIGGER settings_guarded_templates_gallery_del BEFORE DELETE ON public.settings
  FOR EACH ROW WHEN (OLD.key = 'templates.gallery') EXECUTE FUNCTION settings_guarded_keys();
