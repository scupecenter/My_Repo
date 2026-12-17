-- 1109_register_link_required_states: the required-link gate per state (LH-13). Mirror: db/sql/1109_register_link_required_states.sql (kept identical).
--
-- A declared link (register_links) can now be REQUIRED before a record reaches a state: register_links.required_states lists the states in which the link field must be
-- filled. One gate = one (link, state) pair. EVERY gate is OFF by default (the list is empty on every row), so nothing changes until a gate is switched on, one by one,
-- in Settings > Register links (reason and audit, as for the other link switches). The check (trigger b_register_link_required) runs only when a record ENTERS a listed
-- state (insert into it, or a state change to it); a record that already sits in the state, a data reseed and the migration role are not touched. A missing link is refused
-- with 422 validation_failed, code link_required, on /data/<field>. No permission or visibility logic is touched; the catalogue functions only gain the new key.
-- Additive: one column with an empty default, two functions replaced, one helper, one trigger.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS required_states text[] NOT NULL DEFAULT ARRAY[]::text[];

-- reads a states list from a request value (NULL = keep the current list): lowercase state codes, at most 8, distinct, sorted
CREATE OR REPLACE FUNCTION register_link_states(p jsonb, p_keep text[]) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE v text; r text[] := ARRAY[]::text[];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN p_keep; END IF;
  IF jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) > 8 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/required_states', 'invalid', 'A list of at most 8 states.')));
  END IF;
  FOR v IN SELECT jsonb_array_elements_text(p) LOOP
    IF v !~ '^[a-z][a-z_]{0,30}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/required_states', 'invalid', 'A state code.')));
    END IF;
    IF NOT (v = ANY (r)) THEN r := r || v; END IF;
  END LOOP;
  RETURN (SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) FROM unnest(r) x);
END $$;

CREATE OR REPLACE FUNCTION register_link_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_register', k.register_key, 'field', k.field_code, 'to_register', k.target_register,
                'target_record_type', k.target_record_type, 'target_state', k.target_state, 'same_site', k.same_site, 'enforce', k.enforce, 'enabled', k.is_active, 'required_states', to_jsonb(k.required_states))
                ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k),
    'version', (SELECT coalesce(sum(k.rev), 0)::integer FROM public.register_links k),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_register_link_catalogue_save(p_links jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; e jsonb; o public.register_links%ROWTYPE; i int := 0; k text; seen text[] := ARRAY[]::text[]; nxt integer; changed boolean := false; en boolean; rs text[];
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
    PERFORM public.register_link_states(e -> 'required_states', '{}'::text[]);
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
      rs := public.register_link_states(e -> 'required_states', o.required_states);
      UPDATE public.register_links SET is_active = coalesce((e ->> 'enabled')::boolean, o.is_active), enforce = coalesce((e ->> 'enforce')::boolean, o.enforce),
             same_site = coalesce((e ->> 'same_site')::boolean, o.same_site), required_states = rs, rev = o.rev + 1
       WHERE register_key = o.register_key AND field_code = o.field_code
         AND (is_active, enforce, same_site, required_states) IS DISTINCT FROM (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce), coalesce((e ->> 'same_site')::boolean, o.same_site), rs);
      IF FOUND THEN changed := true; END IF;
    ELSE
      INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, required_states, sort_order)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), public.register_link_states(e -> 'required_states', '{}'::text[]), nxt);
      nxt := nxt + 10; changed := true;
    END IF;
  END LOOP;
  IF NOT changed THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The links are already these.')); END IF;
  PERFORM public.log_audit_write('register_links_update', 'setting', 'register_links', jsonb_build_object('links', cur -> 'links'),
    jsonb_build_object('links', public.register_link_catalogue() -> 'links'), btrim(p_reason));
  RETURN public.register_link_catalogue();
END $$;


CREATE OR REPLACE FUNCTION register_link_required() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.register_links; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.state IS NOT DISTINCT FROM NEW.state THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links x WHERE x.register_key = NEW.register_key AND x.is_active AND NEW.state = ANY (x.required_states) ORDER BY x.sort_order, x.field_code LOOP
    IF coalesce(NEW.data ->> k.field_code, '') = '' THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_required', 'A link to a record of ' || k.target_register || ' is required before this record is ' || NEW.state || '.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_register_link_required ON register_records;
CREATE TRIGGER b_register_link_required BEFORE INSERT OR UPDATE OF state ON register_records
  FOR EACH ROW EXECUTE FUNCTION register_link_required();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)', 'register_link_required()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_link_catalogue(), admin_register_link_catalogue_save(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
