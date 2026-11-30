-- 0931 (data intake DI-2, contract 0.15.931): the match engine with a confidence score, and its thresholds in Settings > Imports. Depends on 0930 (alias_norm, entity_aliases).
--
-- data_match(kind, text, limit): which site, contractor or person a written name means. Every candidate carries a score (0 to 100) and the reason:
--   code     100  the text is the Site ID or Site Owner ID (site), the email or employee id (user)
--   alias     98  an active alias of 0930 (the name another file uses)
--   name      95  the name equals the record name after alias_norm (case, accents, Arabic letter forms, punctuation ignored)
--   similar   up to 90  trigram similarity of the normalised names, from 0.4 up
-- The answer also says decision: match (the top score reaches `auto` and leads the second by at least `gap`), review (the top score reaches `review`) or none.
-- The decision is a label only. Nothing here writes a link, accepts a row or changes a record; the staging and review steps (DI-3) decide what happens next.
-- data_match reads every site, contractor and person (the definer sees what row security hides), so it is not granted to the application role. The one door the
-- API uses is data_match_test, for the same right as the aliases (templates edit for all regions), to try a name against the engine.
--
-- Settings > Imports gets one more setting, imports.match = {auto, review, gap} (defaults 90, 60, 10), changed only through admin_set_imports_match
-- (System Admin or an all-regions delegate of settings edit, a reason, If-Match, audited), read by every signed-in user. No table, no permission change.

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.match', '{"auto": 90, "review": 60, "gap": 10}'::jsonb,
        'DI-2 (0931): score thresholds of the data intake match engine. Changed only through admin_set_imports_match.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_imports_match ON settings;
DROP TRIGGER IF EXISTS b_settings_imports_match_update ON settings;
DROP TRIGGER IF EXISTS b_settings_imports_match_delete ON settings;
CREATE TRIGGER b_settings_imports_match BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.match') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imports_match_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.match' OR NEW.key = 'imports.match') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imports_match_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.match') EXECUTE FUNCTION settings_guarded_keys();

-- The thresholds in force; a missing or wrong value reads as the defaults.
CREATE OR REPLACE FUNCTION imports_match_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; a int; r int; g int;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'imports.match';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object'
     AND jsonb_typeof(v -> 'auto') = 'number' AND jsonb_typeof(v -> 'review') = 'number' AND jsonb_typeof(v -> 'gap') = 'number' THEN
    a := floor((v ->> 'auto')::numeric)::int; r := floor((v ->> 'review')::numeric)::int; g := floor((v ->> 'gap')::numeric)::int;
    IF a BETWEEN 50 AND 100 AND r BETWEEN 10 AND a AND g BETWEEN 0 AND 50 THEN
      RETURN jsonb_build_object('auto', a, 'review', r, 'gap', g);
    END IF;
  END IF;
  RETURN jsonb_build_object('auto', 90, 'review', 60, 'gap', 10);
END $$;

CREATE OR REPLACE FUNCTION imports_match_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.imports_match_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.match';
  RETURN jsonb_build_object('auto', c -> 'auto', 'review', c -> 'review', 'gap', c -> 'gap',
    'defaults', jsonb_build_object('auto', 90, 'review', 60, 'gap', 10),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('imports.match'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_imports_match(p_auto integer, p_review integer, p_gap integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_auto IS NULL OR p_auto NOT BETWEEN 50 AND 100 THEN errs := errs || public.reg_err_item('/auto', 'invalid', 'A whole number from 50 to 100.'); END IF;
  IF p_review IS NULL OR p_review NOT BETWEEN 10 AND 100 OR p_review > coalesce(p_auto, 100) THEN errs := errs || public.reg_err_item('/review', 'invalid', 'A whole number from 10 up to the automatic score.'); END IF;
  IF p_gap IS NULL OR p_gap NOT BETWEEN 0 AND 50 THEN errs := errs || public.reg_err_item('/gap', 'invalid', 'A whole number from 0 to 50.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.match', '{"auto": 90, "review": 60, "gap": 10}'::jsonb, 'DI-2 (0931): score thresholds of the data intake match engine.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.match' FOR UPDATE;
  cur := public.imports_match_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('auto', p_auto, 'review', p_review, 'gap', p_gap), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'imports.match';
  res := public.imports_match_json();
  PERFORM public.log_audit_write('imports_match_update', 'setting', 'imports.match',
    jsonb_build_object('auto', cur -> 'auto', 'review', cur -> 'review', 'gap', cur -> 'gap'),
    jsonb_build_object('auto', res -> 'auto', 'review', res -> 'review', 'gap', res -> 'gap'), btrim(p_reason));
  RETURN res;
END $$;

-- The engine. Not granted to the application role (see the header).
CREATE OR REPLACE FUNCTION data_match(p_kind text, p_value text, p_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nv text := public.alias_norm(p_value); rv text := btrim(coalesce(p_value, '')); cfg jsonb := public.imports_match_cfg();
  lim int := least(greatest(coalesce(p_limit, 5), 1), 20); cands jsonb; top int; second int; dec text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('site', 'contractor', 'user') THEN RAISE EXCEPTION 'data_match: kind is site, contractor or user'; END IF;
  IF nv = '' THEN RETURN jsonb_build_object('value', p_value, 'normalised', '', 'candidates', '[]'::jsonb, 'decision', 'none'); END IF;
  WITH c AS (
    SELECT s.id AS tid, s.site_code::text AS code, s.name::text AS label, 100 AS score, 'code'::text AS why FROM public.sites s
      WHERE p_kind = 'site' AND (upper(s.site_code) = upper(rv) OR upper(s.owner_site_id) = upper(rv))
    UNION ALL SELECT s.id, s.site_code::text, s.name::text, 98, 'alias' FROM public.entity_aliases a JOIN public.sites s ON s.id = a.target_id
      WHERE p_kind = 'site' AND a.kind = 'site' AND a.alias = nv AND a.is_active
    UNION ALL SELECT s.id, s.site_code::text, s.name::text, 95, 'name' FROM public.sites s
      WHERE p_kind = 'site' AND (public.alias_norm(s.name) = nv OR public.alias_norm(s.name_ar) = nv)
    UNION ALL SELECT s.id, s.site_code::text, s.name::text, round(90 * greatest(similarity(public.alias_norm(s.name), nv), similarity(public.alias_norm(s.name_ar), nv)))::int, 'similar'
      FROM public.sites s WHERE p_kind = 'site' AND greatest(similarity(public.alias_norm(s.name), nv), similarity(public.alias_norm(s.name_ar), nv)) >= 0.4
    UNION ALL SELECT e.id, e.name::text, e.name::text, 98, 'alias' FROM public.entity_aliases a JOIN public.external_parties e ON e.id = a.target_id
      WHERE p_kind = 'contractor' AND a.kind = 'contractor' AND a.alias = nv AND a.is_active
    UNION ALL SELECT e.id, e.name::text, e.name::text, 95, 'name' FROM public.external_parties e WHERE p_kind = 'contractor' AND public.alias_norm(e.name) = nv
    UNION ALL SELECT e.id, e.name::text, e.name::text, round(90 * similarity(public.alias_norm(e.name), nv))::int, 'similar'
      FROM public.external_parties e WHERE p_kind = 'contractor' AND similarity(public.alias_norm(e.name), nv) >= 0.4
    UNION ALL SELECT u.id, u.email::text, u.display_name::text, 100, 'code' FROM public.users u
      WHERE p_kind = 'user' AND (lower(u.email) = lower(rv) OR u.employee_id::text = rv)
    UNION ALL SELECT u.id, u.email::text, u.display_name::text, 98, 'alias' FROM public.entity_aliases a JOIN public.users u ON u.id = a.target_id
      WHERE p_kind = 'user' AND a.kind = 'user' AND a.alias = nv AND a.is_active
    UNION ALL SELECT u.id, u.email::text, u.display_name::text, 95, 'name' FROM public.users u WHERE p_kind = 'user' AND public.alias_norm(u.display_name) = nv
    UNION ALL SELECT u.id, u.email::text, u.display_name::text, round(90 * similarity(public.alias_norm(u.display_name), nv))::int, 'similar'
      FROM public.users u WHERE p_kind = 'user' AND similarity(public.alias_norm(u.display_name), nv) >= 0.4
  ), best AS (
    SELECT DISTINCT ON (tid) tid, code, label, score, why FROM c ORDER BY tid, score DESC
  ), ranked AS (
    SELECT * FROM best ORDER BY score DESC, label, tid LIMIT lim
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('target_id', tid, 'code', code, 'label', label, 'score', score, 'reason', why) ORDER BY score DESC, label, tid), '[]'::jsonb)
    INTO cands FROM ranked;
  top := (cands -> 0 ->> 'score')::int;
  second := (cands -> 1 ->> 'score')::int;
  dec := CASE
    WHEN top IS NULL THEN 'none'
    WHEN top >= (cfg ->> 'auto')::int AND (second IS NULL OR top - second >= (cfg ->> 'gap')::int) THEN 'match'
    WHEN top >= (cfg ->> 'review')::int THEN 'review'
    ELSE 'none' END;
  RETURN jsonb_build_object('value', p_value, 'normalised', nv, 'candidates', cands, 'decision', dec);
END $$;

-- The door of the API: try up to 50 names against the engine. Same right as the aliases (templates edit for all regions).
CREATE OR REPLACE FUNCTION data_match_test(p_kind text, p_values jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; out jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Trying the match engine needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('site', 'contractor', 'user') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'kind is site, contractor or user.'); END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'array' OR jsonb_array_length(p_values) NOT BETWEEN 1 AND 50 THEN
    errs := errs || public.reg_err_item('/values', 'invalid', 'A list of 1 to 50 names.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT jsonb_agg(public.data_match(p_kind, v.t, 5) ORDER BY v.n) INTO out FROM jsonb_array_elements_text(p_values) WITH ORDINALITY AS v(t, n);
  RETURN jsonb_build_object('thresholds', public.imports_match_cfg(), 'results', coalesce(out, '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imports_match_cfg()', 'imports_match_json()', 'admin_set_imports_match(integer,integer,integer,text,integer)', 'data_match(text,text,integer)', 'data_match_test(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON sites, users, external_parties, entity_aliases TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION imports_match_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_imports_match(integer, integer, integer, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION data_match_test(text, jsonb) TO pmis_app;
  END IF;
END $$;
