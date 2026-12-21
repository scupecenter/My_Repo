-- 12414_site_hub_list_identifiers: Site Hub slice 1 (decision 450). The standard and additional Site Hub lists
-- are defined in Settings > Registers > Site Hub alone; each list row of the site_hub section of ui.features
-- (0997) may now carry its identifiers: register_key and field_codes from the one register catalogue, a PLC
-- stage_code (#3916) and a WBS package_code (#3873). No Excel seed, no second engine, no new table: the
-- stored text of ui_features_validate() is patched IN PLACE and idempotently, so every section added by other
-- migrations stays, and rows without identifiers keep validating exactly as before.
-- Mirror: db/sql/12414_site_hub_list_identifiers.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  keys_old text := $old$WHERE key_name NOT IN ('key', 'en', 'ar')$old$;
  keys_new text := $new$WHERE key_name NOT IN ('key', 'en', 'ar', 'register_key', 'field_codes', 'stage_code', 'package_code')$new$;
  tail_old text := $old$OR (SELECT count(*) FROM jsonb_array_elements(s -> 'names') d WHERE lower(regexp_replace(btrim(d ->> 'ar'), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(e ->> 'ar'), '\s+', ' ', 'g'))) > 1)$old$;
  tail_new text := $new$OR (SELECT count(*) FROM jsonb_array_elements(s -> 'names') d WHERE lower(regexp_replace(btrim(d ->> 'ar'), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(e ->> 'ar'), '\s+', ' ', 'g'))) > 1
                         OR (e ? 'register_key' AND (jsonb_typeof(e -> 'register_key') <> 'string' OR (e ->> 'register_key') !~ '^[a-z][a-z0-9_]{0,60}$'))
                         OR (e ? 'field_codes' AND NOT (e ? 'register_key'))
                         OR (e ? 'field_codes' AND CASE WHEN jsonb_typeof(e -> 'field_codes') <> 'array' THEN true
                              ELSE jsonb_array_length(e -> 'field_codes') > 100
                                OR EXISTS (SELECT 1 FROM jsonb_array_elements(e -> 'field_codes') fc WHERE jsonb_typeof(fc) <> 'string' OR (fc #>> '{}') !~ '^[a-z][a-z0-9_]{0,60}$')
                                OR (SELECT count(*) FROM jsonb_array_elements_text(e -> 'field_codes')) <> (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(e -> 'field_codes') x)
                              END)
                         OR (e ? 'stage_code' AND (jsonb_typeof(e -> 'stage_code') <> 'string' OR (e ->> 'stage_code') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$'))
                         OR (e ? 'package_code' AND (jsonb_typeof(e -> 'package_code') <> 'string' OR (e ->> 'package_code') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$')))$new$;
BEGIN
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('register_key' IN def) = 0 THEN
    IF position(keys_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no site_hub names key list to patch'; END IF;
    IF position(tail_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no site_hub names tail to patch'; END IF;
    EXECUTE replace(replace(def, keys_old, keys_new), tail_old, tail_new);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'site_hub_list_identifiers_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'site_hub list rows may carry register_key, field_codes, stage_code, package_code'),
        'Site Hub lists defined in Settings > Registers alone, bound by register/field/stage/package identifiers (migration 12414, contract 0.15.12414).'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'site_hub_list_identifiers_applied');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- Existence door for a WBS package_code binding (slice 1): the application role holds no grant on
-- pmo_wbs_nodes (#3873), so the save path asks this definer door. Dynamic SQL keeps a fresh lexical
-- replay (12414 before 9648) safe: no WBS table yet means no package exists yet.
CREATE OR REPLACE FUNCTION public.site_hub_package_code_exists(p_code text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE ok boolean;
BEGIN
  IF to_regclass('public.pmo_wbs_nodes') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_wbs_nodes WHERE code = $1 AND removed_at IS NULL AND node_kind = ''work_package'')'
    INTO ok USING p_code;
  RETURN coalesce(ok, false);
END $$;
ALTER FUNCTION public.site_hub_package_code_exists(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.site_hub_package_code_exists(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.site_hub_package_code_exists(text) TO sham_app, pmis_app;
