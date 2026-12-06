-- Derived values can be STORED (full-automation review 2026-12-05, gap G11; docs/plans/2026-12-05-derive-store-mode.md).
-- derive.rules (0363) show a value taken from another register but never keep it, so export, search, alert rules and link triggers never see it (0363 left the
-- fill-at-approval mode as a proposal). One engine: a rule gets `mode` ("show", the default and today's behaviour, or "store") and, for store, a `target_field`.
--   * admin_save_derive_rules is patched in place (anchored, idempotent): `mode` and `target_field` are known keys; a store rule must name an active, writable (not derived,
--     not auto-numbered) field of the target register whose type is text for a company value, or the type of the source field.
--   * derive_values() skips store rules: a field with a store rule no longer shows as derived, it holds the value.
--   * derive_store_value(rule, site, data): the same source lookup as 0363 (the record named by the link field, else the latest approved record of the same site).
--   * At the final approval of a source record the existing link-fill apply path (reg_link_fills_apply, trigger zz_reg_link_fills, same event) also calls
--     derive_store_on_approved(): each enabled store rule fills the target records that are still in ENTRY and have the target field empty, audited as derive_stored.
--   * When a target record in entry is saved (reg_computed_apply, BEFORE INSERT OR UPDATE OF data) and the source is already approved, an EMPTY target field is filled once.
--   * A typed value is never overwritten and an approved target is never touched. No trigger, table, grant or permission is added; no store rule is seeded, so nothing changes
--     until an administrator saves one.
-- Mirror: apps/api/prisma/migrations/4217_derive_store_mode/migration.sql (byte-identical). SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);

-- the value a store rule gives for a target record (site and data); NULL when there is no approved source or the source value is empty
CREATE OR REPLACE FUNCTION derive_store_value(p_rule jsonb, p_site uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE src record; lf text := coalesce(p_rule ->> 'link_field', ''); lv text := p_data ->> (p_rule ->> 'link_field');
BEGIN
  IF p_data IS NULL THEN RETURN NULL; END IF;
  IF lf <> '' AND lv IS NOT NULL AND lv !~ '^[0-9a-f-]{36}$' THEN lv := NULL; END IF;
  IF p_rule ->> 'source' = 'external_party' THEN
    SELECT p.name AS v INTO src
      FROM public.register_records s JOIN public.external_parties p ON p.id = s.external_party_id
      WHERE s.register_key = p_rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
        AND ((lf <> '' AND lv IS NOT NULL AND (s.id::text = lv OR s.entity_id::text = lv))
             OR ((lf = '' OR coalesce((p_rule ->> 'site_fallback')::boolean, false)) AND p_site IS NOT NULL AND s.site_id = p_site))
      ORDER BY (lf <> '' AND lv IS NOT NULL AND (s.id::text = lv OR s.entity_id::text = lv)) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
    IF src.v IS NULL THEN RETURN NULL; END IF;
    RETURN to_jsonb(src.v);
  END IF;
  SELECT s.data -> (p_rule ->> 'source') AS v INTO src
    FROM public.register_records s
    WHERE s.register_key = p_rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
      AND coalesce(s.data ->> (p_rule ->> 'source'), '') <> ''
      AND ((lf <> '' AND lv IS NOT NULL AND (s.id::text = lv OR s.entity_id::text = lv))
           OR ((lf = '' OR coalesce((p_rule ->> 'site_fallback')::boolean, false)) AND p_site IS NOT NULL AND s.site_id = p_site))
    ORDER BY (lf <> '' AND lv IS NOT NULL AND (s.id::text = lv OR s.entity_id::text = lv)) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
  RETURN src.v;
END $$;

-- target save: fill the empty target fields of a record still in entry (the BEFORE trigger passes its row data and gets the data back)
CREATE OR REPLACE FUNCTION derive_store_apply_row(p_register text, p_state text, p_site uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rules jsonb; rule jsonb; v jsonb; d jsonb := p_data;
BEGIN
  IF p_state IS DISTINCT FROM 'entry' OR p_data IS NULL THEN RETURN p_data; END IF;
  SELECT s.value -> 'rules' INTO rules FROM public.settings s WHERE s.key = 'derive.rules';
  IF rules IS NULL OR jsonb_typeof(rules) <> 'array' THEN RETURN p_data; END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(rules) LOOP
    IF rule ->> 'mode' IS DISTINCT FROM 'store' OR coalesce((rule ->> 'enabled')::boolean, false) IS NOT TRUE OR rule ->> 'target_register' <> p_register
       OR coalesce(rule ->> 'target_field', '') = '' THEN CONTINUE; END IF;
    IF coalesce(d ->> (rule ->> 'target_field'), '') <> '' THEN CONTINUE; END IF;
    v := public.derive_store_value(rule, p_site, d);
    IF v IS NOT NULL AND v <> 'null'::jsonb THEN d := jsonb_set(d, ARRAY[rule ->> 'target_field'], v); END IF;
  END LOOP;
  RETURN d;
END $$;

-- source approval: fill the target records still in entry
CREATE OR REPLACE FUNCTION derive_store_on_approved(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.register_records%ROWTYPE; rules jsonb; rule jsonb; tgt record; v jsonb; lf text;
BEGIN
  SELECT * INTO n FROM public.register_records WHERE id = p_id;
  IF NOT FOUND OR NOT n.is_current OR n.state <> 'approved' THEN RETURN; END IF;
  SELECT s.value -> 'rules' INTO rules FROM public.settings s WHERE s.key = 'derive.rules';
  IF rules IS NULL OR jsonb_typeof(rules) <> 'array' THEN RETURN; END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(rules) LOOP
    IF rule ->> 'mode' IS DISTINCT FROM 'store' OR coalesce((rule ->> 'enabled')::boolean, false) IS NOT TRUE OR rule ->> 'source_register' <> n.register_key
       OR coalesce(rule ->> 'target_field', '') = '' THEN CONTINUE; END IF;
    lf := coalesce(rule ->> 'link_field', '');
    FOR tgt IN SELECT t.id, t.site_id, t.data, t.region_id FROM public.register_records t
                WHERE t.register_key = rule ->> 'target_register' AND t.is_current AND t.state = 'entry' AND t.id <> n.id
                  AND coalesce(t.data ->> (rule ->> 'target_field'), '') = ''
                  AND ((lf <> '' AND (t.data ->> lf) ~ '^[0-9a-f-]{36}$' AND (n.id::text = t.data ->> lf OR n.entity_id::text = t.data ->> lf))
                       OR ((lf = '' OR coalesce((rule ->> 'site_fallback')::boolean, false)) AND t.site_id IS NOT NULL AND t.site_id = n.site_id)) LOOP
      v := public.derive_store_value(rule, tgt.site_id, tgt.data);
      IF v IS NULL OR v = 'null'::jsonb THEN CONTINUE; END IF;
      UPDATE public.register_records SET data = jsonb_set(data, ARRAY[rule ->> 'target_field'], v) WHERE id = tgt.id;
      IF public.app_actor() IS NOT NULL THEN
        PERFORM public.log_audit_write('derive_stored', 'register_record', tgt.id::text, jsonb_build_object(rule ->> 'target_field', NULL),
                  jsonb_build_object(rule ->> 'target_field', v), 'stored by rule ' || (rule ->> 'key') || ' from the approved record ' || n.id::text, tgt.site_id, tgt.region_id);
      ELSE
        -- an import or a job approved the record: log_audit_write needs a signed-in person, so the row is written directly as the System actor (as 1368 does)
        INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
        VALUES ('derive_stored', 'register_record', tgt.id::text, tgt.site_id, tgt.region_id, jsonb_build_object(rule ->> 'target_field', NULL),
                jsonb_build_object(rule ->> 'target_field', v), 'stored by rule ' || (rule ->> 'key') || ' from the approved record ' || n.id::text, public.system_user_id());
      END IF;
    END LOOP;
  END LOOP;
END $$;

DO $$
DECLARE def text; pos int; f text;
BEGIN
  -- the validation of the settings door
  def := pg_get_functiondef('public.admin_save_derive_rules(jsonb,text,integer)'::regprocedure);
  IF position('target_field' IN def) = 0 THEN
    IF position('''link_field'', ''site_fallback'') THEN' IN def) = 0 OR position(E'    END IF;\n    i := i + 1;' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_derive_rules() text has changed, cannot patch'; END IF;
    def := replace(def, '''link_field'', ''site_fallback'') THEN', '''link_field'', ''site_fallback'', ''mode'', ''target_field'') THEN');
    def := replace(def, E'    END IF;\n    i := i + 1;',
      E'      IF r ? ''mode'' AND (jsonb_typeof(r -> ''mode'') <> ''string'' OR r ->> ''mode'' NOT IN (''show'', ''store'')) THEN errs := errs || public.reg_err_item(''/rules/'' || i || ''/mode'', ''invalid'', ''show or store.''); END IF;\n'
      || E'      IF r ->> ''mode'' = ''store'' THEN\n'
      || E'        IF NOT EXISTS (SELECT 1 FROM public.register_fields t LEFT JOIN public.register_fields s ON s.register_key = r ->> ''source_register'' AND s.code = r ->> ''source'' AND s.is_active\n'
      || E'                        WHERE t.register_key = r ->> ''target_register'' AND t.code = r ->> ''target_field'' AND t.is_active AND NOT t.derived\n'
      || E'                          AND NOT coalesce(jsonb_typeof(t.options) = ''object'' AND t.options ->> ''format'' = ''auto_number'', false)\n'
      || E'                          AND t.field_type IN (''text'', ''date'', ''number'', ''list_code'', ''list'')\n'
      || E'                          AND ((r ->> ''source'' = ''external_party'' AND t.field_type = ''text'') OR (r ->> ''source'' <> ''external_party'' AND s.field_type = t.field_type))) THEN\n'
      || E'          errs := errs || public.reg_err_item(''/rules/'' || i || ''/target_field'', ''unknown_field'', ''An active field of the target register that people can type in, of the same type as the value (text for a company).'');\n'
      || E'        END IF;\n'
      || E'      ELSIF r ? ''target_field'' AND jsonb_typeof(r -> ''target_field'') <> ''null'' THEN errs := errs || public.reg_err_item(''/rules/'' || i || ''/target_field'', ''invalid'', ''Only a store rule has a target field.'');\n'
      || E'      END IF;\n'
      || E'    END IF;\n    i := i + 1;');
    EXECUTE def;
  END IF;

  -- show mode skips store rules
  def := pg_get_functiondef('public.derive_values(uuid[])'::regprocedure);
  IF position('''store''' IN def) = 0 THEN
    pos := position('rule ->> ''target_register'' <> rec.register_key THEN CONTINUE; END IF;' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'derive_values() text has changed, cannot patch'; END IF;
    pos := pos + length('rule ->> ''target_register'' <> rec.register_key THEN CONTINUE; END IF;') - 1;
    EXECUTE left(def, pos) || E'\n      IF rule ->> ''mode'' = ''store'' THEN CONTINUE; END IF;' || substr(def, pos + 1);
  END IF;

  -- source approval: the existing link-fill apply path
  def := pg_get_functiondef('public.reg_link_fills_apply()'::regprocedure);
  IF position('derive_store_on_approved' IN def) = 0 THEN
    pos := position('THEN RETURN NEW; END IF;' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_link_fills_apply() text has changed, cannot patch'; END IF;
    pos := pos + length('THEN RETURN NEW; END IF;') - 1;
    EXECUTE left(def, pos) || E'\n  PERFORM public.derive_store_on_approved(NEW.id);' || substr(def, pos + 1);
  END IF;

  -- target save
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('derive_store_apply_row' IN def) = 0 THEN
    pos := position(E'BEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no BEGIN to patch'; END IF;
    EXECUTE left(def, pos + 5) || E'  NEW.data := public.derive_store_apply_row(NEW.register_key, NEW.state, NEW.site_id, NEW.data);\n' || substr(def, pos + 6);
  END IF;

  FOREACH f IN ARRAY ARRAY['derive_store_value(jsonb,uuid,jsonb)', 'derive_store_apply_row(text,text,uuid,jsonb)', 'derive_store_on_approved(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
GRANT INSERT ON public.audit_log TO pmis_definer;
