-- 4332_register_link_labels_admin: Settings > Register links edits the label fields and the target record type of a link (links review gap 35).
-- Mirror: db/sql/4332_register_link_labels_admin.sql (kept identical to apps/api/prisma/migrations/4332_register_link_labels_admin/migration.sql).
--
-- The catalogue save of 0713 set only register, field, target, enforce, same_site and enabled: a link's target_record_type and label_fields kept
-- their defaults (any type; `code` and `name`), and a target register without those two keys showed blank labels in the picker. Now the same screen
-- edits them, for a new link and for an existing one. The register, field and target of an existing link still never change, and a link is still
-- switched off, never removed.
--   * register_link_label_fields_ok(target, label_fields): the syntax of 0409 checked against the target register: 1 to 6 tokens, `a|b` alternates,
--     `field>key`, `@party`; a plain token (and the field of `field>key`) must be a field of the target register. Read only.
--   * register_link_catalogue(): each link now also answers its label_fields (the pickers already read them from the table).
--   * admin_register_link_catalogue_save(links, reason, version): a link row may carry target_record_type (a record type of the target register, or
--     null for any) and label_fields. Both are validated when they change (the seeded lists pass through unchanged), both bump the row's rev, both
--     land in the same audit row as every other change of this screen.
-- Additive: one read-only helper; the two functions of 0713 are this feature's own and are replaced whole. No table, no column (both exist), no
-- settings key, no permission change.

CREATE OR REPLACE FUNCTION register_link_label_fields_ok(p_target text, p_lf jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tok text; seg text;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  IF p_lf IS NULL OR jsonb_typeof(p_lf) <> 'array' OR jsonb_array_length(p_lf) < 1 OR jsonb_array_length(p_lf) > 6 THEN RETURN false; END IF;
  FOR tok IN SELECT * FROM jsonb_array_elements_text(p_lf) LOOP
    IF length(tok) > 80 THEN RETURN false; END IF;
    FOR seg IN SELECT btrim(x) FROM unnest(string_to_array(tok, '|')) x LOOP
      IF seg = '@party' THEN CONTINUE; END IF;
      IF seg ~ '^[a-z][a-z0-9_]{0,40}>[a-z][a-z0-9_]{0,40}$' THEN
        IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_target AND f.code = split_part(seg, '>', 1)) THEN RETURN false; END IF;
      ELSIF seg ~ '^[a-z][a-z0-9_]{0,40}$' THEN
        IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_target AND f.code = seg) THEN RETURN false; END IF;
      ELSE
        RETURN false;
      END IF;
    END LOOP;
  END LOOP;
  RETURN true;
END $$;
COMMENT ON FUNCTION register_link_label_fields_ok(text, jsonb) IS '4332: the label-fields syntax of 0409 checked against the target register (Settings > Register links).';

CREATE OR REPLACE FUNCTION register_link_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_register', k.register_key, 'field', k.field_code, 'to_register', k.target_register,
                'target_record_type', k.target_record_type, 'target_state', k.target_state, 'label_fields', to_jsonb(k.label_fields),
                'same_site', k.same_site, 'enforce', k.enforce, 'enabled', k.is_active)
                ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k),
    'version', (SELECT coalesce(sum(k.rev), 0)::integer FROM public.register_links k),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_register_link_catalogue_save(p_links jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; e jsonb; o public.register_links%ROWTYPE; i int := 0; k text; seen text[] := ARRAY[]::text[]; nxt integer; changed boolean := false;
        nrt text; nlf text[];
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_links IS NULL OR jsonb_typeof(p_links) <> 'array' OR jsonb_array_length(p_links) > 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'invalid', 'A list of at most 300 links.')));
  END IF;
  LOCK TABLE public.register_links IN SHARE ROW EXCLUSIVE MODE;
  cur := public.register_link_catalogue();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  -- validate the whole list first, so a refused list changes nothing
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    i := i + 1;
    IF jsonb_typeof(e) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'invalid', 'An object.'))); END IF;
    FOREACH k IN ARRAY ARRAY['from_register', 'field', 'to_register'] LOOP
      IF coalesce(e ->> k, '') !~ '^[a-z][a-z0-9_]{0,63}$' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/' || k, 'invalid', 'A register key or field code.')));
      END IF;
    END LOOP;
    IF (e ->> 'from_register') || '.' || (e ->> 'field') = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'duplicate', 'One link per field.')));
    END IF;
    seen := seen || ((e ->> 'from_register') || '.' || (e ->> 'field'));
    SELECT * INTO o FROM public.register_links x WHERE x.register_key = e ->> 'from_register' AND x.field_code = e ->> 'field';
    IF FOUND THEN
      IF o.target_register <> e ->> 'to_register' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/to_register', 'builtin', 'A declared link keeps its target; switch it off instead.')));
      END IF;
      -- the record type and the label fields are validated when they change; what is stored already passed (or is a seed of an earlier migration)
      IF (e ? 'target_record_type') AND nullif(e ->> 'target_record_type', '') IS DISTINCT FROM o.target_record_type AND e ->> 'target_record_type' IS NOT NULL THEN
        IF (e ->> 'target_record_type') !~ '^[a-z][a-z0-9_]{0,63}$'
           OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = o.target_register AND e ->> 'target_record_type' = ANY (d.record_types)) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/target_record_type', 'unknown_record_type', 'Not a record type of the target register.')));
        END IF;
      END IF;
      IF (e ? 'label_fields') AND (e -> 'label_fields') IS DISTINCT FROM to_jsonb(o.label_fields) THEN
        IF NOT public.register_link_label_fields_ok(o.target_register, e -> 'label_fields') THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/label_fields', 'invalid', 'One to six label fields of the target register (a|b, field>key, @party).')));
        END IF;
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'from_register' AND d.kind = 'register')
       OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'to_register' AND d.kind = 'register') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'unknown_register', 'Both registers must exist.')));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = e ->> 'from_register' AND f.code = e ->> 'field' AND f.field_type = 'text') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/field', 'unknown_field', 'A text field of the source register.')));
      END IF;
      IF e ->> 'target_record_type' IS NOT NULL THEN
        IF (e ->> 'target_record_type') !~ '^[a-z][a-z0-9_]{0,63}$'
           OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'to_register' AND e ->> 'target_record_type' = ANY (d.record_types)) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/target_record_type', 'unknown_record_type', 'Not a record type of the target register.')));
        END IF;
      END IF;
      IF (e ? 'label_fields') AND NOT public.register_link_label_fields_ok(e ->> 'to_register', e -> 'label_fields') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/label_fields', 'invalid', 'One to six label fields of the target register (a|b, field>key, @party).')));
      END IF;
    END IF;
  END LOOP;
  -- nothing is deleted: a declared link missing from the new list is refused
  IF EXISTS (SELECT 1 FROM public.register_links x WHERE NOT ((x.register_key || '.' || x.field_code) = ANY (seen))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'no_delete', 'A link is switched off, never removed.')));
  END IF;
  SELECT coalesce(max(sort_order), 0) + 10 INTO nxt FROM public.register_links;
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    SELECT * INTO o FROM public.register_links x WHERE x.register_key = e ->> 'from_register' AND x.field_code = e ->> 'field';
    IF FOUND THEN
      nrt := CASE WHEN e ? 'target_record_type' THEN nullif(e ->> 'target_record_type', '') ELSE o.target_record_type END;
      nlf := CASE WHEN e ? 'label_fields' THEN (SELECT array_agg(x) FROM jsonb_array_elements_text(e -> 'label_fields') x) ELSE o.label_fields END;
      UPDATE public.register_links SET is_active = coalesce((e ->> 'enabled')::boolean, o.is_active), enforce = coalesce((e ->> 'enforce')::boolean, o.enforce),
             same_site = coalesce((e ->> 'same_site')::boolean, o.same_site), target_record_type = nrt, label_fields = nlf, rev = o.rev + 1
       WHERE register_key = o.register_key AND field_code = o.field_code
         AND (is_active, enforce, same_site, target_record_type, label_fields)
             IS DISTINCT FROM (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce),
                               coalesce((e ->> 'same_site')::boolean, o.same_site), nrt, nlf);
      IF FOUND THEN changed := true; END IF;
    ELSE
      INSERT INTO public.register_links (register_key, field_code, target_register, target_record_type, label_fields, enforce, same_site, is_active, sort_order)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', nullif(e ->> 'target_record_type', ''),
              coalesce((SELECT array_agg(x) FROM jsonb_array_elements_text(e -> 'label_fields') x), ARRAY['code', 'name']::text[]),
              coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false), coalesce((e ->> 'enabled')::boolean, true), nxt);
      nxt := nxt + 10; changed := true;
    END IF;
  END LOOP;
  IF NOT changed THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The links are already these.')); END IF;
  PERFORM public.log_audit_write('register_links_update', 'setting', 'register_links', jsonb_build_object('links', cur -> 'links'),
    jsonb_build_object('links', public.register_link_catalogue() -> 'links'), btrim(p_reason));
  RETURN public.register_link_catalogue();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_link_label_fields_ok(text,jsonb)', 'register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_link_label_fields_ok(text, jsonb), register_link_catalogue(), admin_register_link_catalogue_save(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
