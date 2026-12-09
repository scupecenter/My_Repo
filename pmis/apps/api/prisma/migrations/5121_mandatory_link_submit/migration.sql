-- 5121_mandatory_link_submit: a register link can be made mandatory before submit. Mirror: db/sql/5121_mandatory_link_submit.sql (kept identical to apps/api/prisma/migrations/5121_mandatory_link_submit/migration.sql).
--
-- Spec: docs/plans/specs/mandatory-link-before-submit.md. Additive; off by default; no role, permission key or grant of a role changes.
--   * register_links.required_before_submit boolean NOT NULL DEFAULT false: when on, a record of that register cannot leave entry (submit, also a resubmission
--     after a rejection) until the link field holds the id of an existing, not voided record of the target register (and of the target record type when given).
--     A dangling id counts as empty. A draft is saved as before.
--   * register_link_required_missing(record): the list of link fields that block the submit (read by the trigger, and by the dry run).
--   * trigger register_link_required_submit: BEFORE UPDATE OF state on register_records, only for entry -> in_review / in_approval / approved. It is the one door, so the
--     single submit, the import of a batch (imp_submit_batch) and any other path that submits are checked the same way. Records already submitted or approved are not touched.
--   * Admin override: the System Admin can submit with the link empty by giving a reason (transaction setting app.link_required_override, set by the API from the
--     request); the override is written to the audit log with the reason and the fields skipped. For anyone else the setting changes nothing.
--   * register_link_catalogue() shows the flag; admin_register_link_catalogue_save() sets it (reason, ETag and audit with before and after, as for the other flags).
--   * register_link_required_preview(register, field): how many open drafts of that register would be blocked by switching the flag on (read only).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS required_before_submit boolean NOT NULL DEFAULT false;

-- the link fields of a record that block its submit
CREATE OR REPLACE FUNCTION register_link_required_missing(p_register text, p_data jsonb) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.register_links; v text; out text[] := ARRAY[]::text[];
BEGIN
  FOR k IN SELECT * FROM public.register_links x WHERE x.register_key = p_register AND x.required_before_submit AND x.is_active ORDER BY x.sort_order, x.field_code LOOP
    v := p_data ->> k.field_code;
    IF coalesce(btrim(v), '') = '' OR btrim(v) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NOT EXISTS (SELECT 1 FROM public.register_records t
                       WHERE t.register_key = k.target_register AND t.entity_id = btrim(v)::uuid AND t.state <> 'voided'
                         AND (k.target_record_type IS NULL OR t.record_type = k.target_record_type)) THEN
      out := out || k.field_code;
    END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION register_link_required_submit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE miss text[]; errs jsonb := '[]'::jsonb; f text; why text := nullif(btrim(coalesce(current_setting('app.link_required_override', true), '')), '');
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  miss := public.register_link_required_missing(NEW.register_key, NEW.data);
  IF cardinality(miss) = 0 THEN RETURN NEW; END IF;
  IF why IS NOT NULL AND length(why) >= 3 AND public.app_actor_is_system_admin() THEN
    PERFORM public.log_audit_write('register_link_required_override', 'register_record', NEW.id::text, jsonb_build_object('missing', to_jsonb(miss)),
      jsonb_build_object('state', NEW.state), why, NEW.site_id, NEW.region_id);
    RETURN NEW;
  END IF;
  FOREACH f IN ARRAY miss LOOP
    errs := errs || public.reg_err_item('/data/' || f, 'link_required', 'This link must point to an existing record before the record is submitted.');
  END LOOP;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_register_link_required_submit ON public.register_records;
CREATE TRIGGER b_register_link_required_submit BEFORE UPDATE OF state ON public.register_records FOR EACH ROW
  WHEN (OLD.state = 'entry' AND NEW.state IN ('in_review', 'in_approval', 'approved'))
  EXECUTE FUNCTION public.register_link_required_submit();

-- the dry run: open drafts that the flag would block
CREATE OR REPLACE FUNCTION register_link_required_preview(p_register text, p_field text) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.register_links; n integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', false);
  SELECT * INTO k FROM public.register_links x WHERE x.register_key = p_register AND x.field_code = p_field;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT count(*)::integer INTO n FROM public.register_records r
   WHERE r.register_key = p_register AND r.state = 'entry'
     AND (coalesce(btrim(r.data ->> p_field), '') = '' OR btrim(r.data ->> p_field) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR NOT EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = k.target_register AND t.entity_id = btrim(r.data ->> p_field)::uuid AND t.state <> 'voided'
                          AND (k.target_record_type IS NULL OR t.record_type = k.target_record_type)));
  RETURN n;
END $$;

-- the catalogue shows the flag
CREATE OR REPLACE FUNCTION register_link_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_register', k.register_key, 'field', k.field_code, 'to_register', k.target_register,
                'target_record_type', k.target_record_type, 'target_state', k.target_state, 'same_site', k.same_site, 'enforce', k.enforce, 'enabled', k.is_active,
                'required_before_submit', k.required_before_submit)
                ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k),
    'version', (SELECT coalesce(sum(k.rev), 0)::integer FROM public.register_links k),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- the save sets the flag (the whole function is this feature's own, replaced whole; the checks and the audit are those of 0713)
CREATE OR REPLACE FUNCTION admin_register_link_catalogue_save(p_links jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; e jsonb; o public.register_links%ROWTYPE; i int := 0; k text; seen text[] := ARRAY[]::text[]; nxt integer; changed boolean := false; en boolean;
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
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'from_register' AND d.kind = 'register')
       OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'to_register' AND d.kind = 'register') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'unknown_register', 'Both registers must exist.')));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = e ->> 'from_register' AND f.code = e ->> 'field' AND f.field_type = 'text') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/field', 'unknown_field', 'A text field of the source register.')));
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
      UPDATE public.register_links SET is_active = coalesce((e ->> 'enabled')::boolean, o.is_active), enforce = coalesce((e ->> 'enforce')::boolean, o.enforce),
             same_site = coalesce((e ->> 'same_site')::boolean, o.same_site), required_before_submit = coalesce((e ->> 'required_before_submit')::boolean, o.required_before_submit), rev = o.rev + 1
       WHERE register_key = o.register_key AND field_code = o.field_code
         AND (is_active, enforce, same_site, required_before_submit) IS DISTINCT FROM (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce),
             coalesce((e ->> 'same_site')::boolean, o.same_site), coalesce((e ->> 'required_before_submit')::boolean, o.required_before_submit));
      IF FOUND THEN changed := true; END IF;
    ELSE
      INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, required_before_submit, sort_order)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), coalesce((e ->> 'required_before_submit')::boolean, false), nxt);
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
  FOREACH f IN ARRAY ARRAY['register_link_required_missing(text,jsonb)', 'register_link_required_submit()', 'register_link_required_preview(text,text)', 'register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_link_required_preview(text, text), register_link_catalogue(), admin_register_link_catalogue_save(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
