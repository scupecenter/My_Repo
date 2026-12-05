-- 1099_link_on_target_void: LH-5, the on_target_void policy of the declared register links (R3-20, contract 0.15.1099). Mirror: db/sql/1099_link_on_target_void.sql (kept identical).
--   * register_links.on_target_void: what the void of a linked target means for the rows pointing at it: 'allow' (nothing is said), 'warn'
--     (the void dialog says how many current rows point at the record, counts only) or 'block' (the void is refused while a current row points
--     at it). Default 'warn': no link blocks until a System Admin switches it to 'block' in Settings > Register links.
--   * reg_void_link_check(record): the preflight of the void dialog; counts only, never which rows.
--   * reg_void_record (copy of 0103, one check added): refuses the void while an active link with the 'block' policy has a current row pointing
--     at the record. With the default no link blocks, so nothing changes until a link is switched.
-- Additive: one column with a default; no grant, role, RLS or permission change. The catalogue and its save accept the policy.

ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS on_target_void text NOT NULL DEFAULT 'warn';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'register_links_on_target_void_check') THEN
    ALTER TABLE public.register_links ADD CONSTRAINT register_links_on_target_void_check CHECK (on_target_void IN ('allow', 'warn', 'block'));
  END IF;
END $$;

-- the preflight of the void dialog: per active non-'allow' link targeting this record's register, how many current rows point at it (counts only)
CREATE OR REPLACE FUNCTION public.reg_void_link_check(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.register_records x WHERE x.id = p_record;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist.')); END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', k.register_key, 'field_code', k.field_code, 'policy', k.on_target_void, 'rows', c.n)
                    ORDER BY k.register_key, k.field_code), '[]'::jsonb)
    FROM public.register_links k
    CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM public.register_records x
                        WHERE x.register_key = k.register_key AND x.is_current AND x.state <> 'voided' AND x.id <> p_record
                          AND (x.data ->> k.field_code) IN (r.entity_id::text, r.id::text)) c
    WHERE k.is_active AND k.target_register = r.register_key AND k.on_target_void <> 'allow' AND c.n > 0);
END $$;

-- the catalogue lists the policy with every link (copy of 0713, one key added)
CREATE OR REPLACE FUNCTION public.register_link_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_register', k.register_key, 'field', k.field_code, 'to_register', k.target_register,
                'target_record_type', k.target_record_type, 'target_state', k.target_state, 'same_site', k.same_site, 'enforce', k.enforce, 'enabled', k.is_active,
                'on_target_void', k.on_target_void)
                ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k),
    'version', (SELECT coalesce(sum(k.rev), 0)::integer FROM public.register_links k),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- the save accepts the policy per link (copy of 0713, the on_target_void key added; validated, never blocking by default)
CREATE OR REPLACE FUNCTION public.admin_register_link_catalogue_save(p_links jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; e jsonb; o public.register_links%ROWTYPE; i int := 0; k text; seen text[] := ARRAY[]::text[]; nxt integer; changed boolean := false;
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
    IF coalesce(e ->> 'on_target_void', 'warn') NOT IN ('allow', 'warn', 'block') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/on_target_void', 'invalid', 'allow, warn or block.')));
    END IF;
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
             same_site = coalesce((e ->> 'same_site')::boolean, o.same_site), on_target_void = coalesce(e ->> 'on_target_void', o.on_target_void), rev = o.rev + 1
       WHERE register_key = o.register_key AND field_code = o.field_code
         AND (is_active, enforce, same_site, on_target_void) IS DISTINCT FROM (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce), coalesce((e ->> 'same_site')::boolean, o.same_site), coalesce(e ->> 'on_target_void', o.on_target_void));
      IF FOUND THEN changed := true; END IF;
    ELSE
      INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, on_target_void, sort_order)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), coalesce(e ->> 'on_target_void', 'warn'), nxt);
      nxt := nxt + 10; changed := true;
    END IF;
  END LOOP;
  IF NOT changed THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The links are already these.')); END IF;
  PERFORM public.log_audit_write('register_links_update', 'setting', 'register_links', jsonb_build_object('links', cur -> 'links'),
    jsonb_build_object('links', public.register_link_catalogue() -> 'links'), btrim(p_reason));
  RETURN public.register_link_catalogue();
END $$;

-- the void (copy of 0103, one check added): a 'block' link with a current row pointing at the record refuses the void
CREATE OR REPLACE FUNCTION public.reg_void_record(p_record uuid, p_version int, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); r public.register_records%ROWTYPE; before jsonb;
BEGIN
  r := public.reg_lock(p_record, p_version);
  PERFORM public.reg_lock_check(r.register_key, p_record, NULL, NULL);
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF r.state NOT IN ('entry', 'in_review', 'in_approval') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a record that is not approved yet can be voided (it is ' || r.state || ').'));
  END IF;
  PERFORM public.reg_require_grant(r.register_key, r.region_id, 'delete');
  -- 1099 (0.15.1099): the on_target_void policy 'block' refuses the void while a current row points at the record
  IF EXISTS (SELECT 1 FROM public.register_links k
             WHERE k.is_active AND k.target_register = r.register_key AND k.on_target_void = 'block'
               AND EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = k.register_key AND x.is_current AND x.state <> 'voided'
                           AND x.id <> p_record AND (x.data ->> k.field_code) IN (r.entity_id::text, r.id::text))) THEN
    PERFORM public.wf_err('link_target_blocked', jsonb_build_object('detail', 'A declared link points at this record; the pointing rows are settled first.'));
  END IF;
  before := public.reg_snap(p_record);
  UPDATE public.register_records SET state = 'voided', voided_at = now(), voided_by = actor, void_reason = p_reason, ball_in_court_user_id = NULL, level_opened_at = NULL,
    version = version + 1, updated_at = now() WHERE id = p_record;
  PERFORM public.reg_step(p_record, r.current_level, 'void', actor, p_reason, r.state, 'voided', false, false);
  PERFORM public.reg_audit('register_record_void', p_record, before, public.reg_snap(p_record), p_reason);
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.reg_void_link_check(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.register_link_catalogue() OWNER TO pmis_definer;
  ALTER FUNCTION public.admin_register_link_catalogue_save(jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION public.reg_void_record(uuid, int, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.reg_void_link_check(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.reg_void_link_check(uuid) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION public.register_link_catalogue(), public.admin_register_link_catalogue_save(jsonb, text, integer), public.reg_void_record(uuid, int, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.reg_void_link_check(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.register_link_catalogue(), public.admin_register_link_catalogue_save(jsonb, text, integer), public.reg_void_record(uuid, int, text) TO pmis_app;
  END IF;
END $$;
