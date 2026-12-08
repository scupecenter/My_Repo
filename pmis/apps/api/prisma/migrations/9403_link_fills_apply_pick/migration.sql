-- 9403_link_fills_apply_pick (C3-01): the record-entry consumer of the link fills (0772). Until now only the approval
-- trigger (reg_link_fills_apply) and the Settings page touched register_link_fills, so while the source record was still
-- being typed nothing happened. This door applies the active rules of one link field right when the entry form picks the
-- linked record: the same rules as the trigger (linked record still in entry, target field empty, typed values always
-- win), the same audit kind (register_link_fill), the note says the fill came from a pick.
-- The values come ONLY from the stored source record, re-read here (p_source); caller-supplied values are never trusted.
-- A record not yet saved has no stored values, so a first entry fills nothing on pick; the approval trigger stays the
-- backstop, and a later edit of the saved record fills on pick.
-- The caller must hold create on the source register for the region of the linked record AND for the region of the
-- source record (they are entering such a record), and the stored source record must really name the linked record in
-- its link field, otherwise nothing is filled and nothing is echoed. The write itself stays definer-side like the
-- trigger. Nothing fires for an inactive rule (all seeded rules are OFF until the owner turns them on in Settings >
-- Registers > Fill linked records on approval).
-- Mirror: db/sql/9403_link_fills_apply_pick.sql (byte-identical). Additive and idempotent: a second run changes nothing.

CREATE OR REPLACE FUNCTION public.register_link_fills_apply_pick(p_register_key text, p_link_field text, p_target uuid, p_source uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); k record; tgt record; src record; sv jsonb; nd jsonb; treg text; filled jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT l.target_register INTO treg FROM public.register_links l
   WHERE l.register_key = p_register_key AND l.field_code = p_link_field AND l.is_active;
  IF treg IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/link_field', 'invalid', 'A declared link field of the register.')));
  END IF;
  SELECT t.* INTO tgt FROM public.register_records t
   WHERE t.register_key = treg AND (t.entity_id = p_target OR t.id = p_target) AND t.is_current;
  -- an unknown, gone or replaced target is not an error of the form: nothing is filled
  IF NOT FOUND THEN RETURN jsonb_build_object('filled', filled); END IF;
  -- the values come only from the stored source record, re-read here; caller-supplied values are never trusted
  SELECT s.* INTO src FROM public.register_records s
   WHERE s.register_key = p_register_key AND (s.entity_id = p_source OR s.id = p_source) AND s.is_current;
  IF NOT FOUND THEN RETURN jsonb_build_object('filled', filled); END IF;
  PERFORM public.reg_require_grant(p_register_key, tgt.region_id, 'create');
  PERFORM public.reg_require_grant(p_register_key, src.region_id, 'create');
  -- the source must really link to this target; otherwise nothing is filled (and nothing is echoed)
  IF coalesce(src.data ->> p_link_field, '') <> tgt.entity_id::text AND coalesce(src.data ->> p_link_field, '') <> tgt.id::text THEN
    RETURN jsonb_build_object('filled', filled);
  END IF;
  FOR k IN SELECT f.source_field, f.target_field FROM public.register_link_fills f
            WHERE f.register_key = p_register_key AND f.link_field = p_link_field AND f.is_active
            ORDER BY f.sort_order, f.target_field LOOP
    sv := src.data -> k.source_field;
    IF sv IS NULL OR sv = 'null'::jsonb OR coalesce(src.data ->> k.source_field, '') = '' THEN CONTINUE; END IF;
    IF tgt.state <> 'entry' OR coalesce(tgt.data ->> k.target_field, '') <> '' THEN CONTINUE; END IF;
    nd := tgt.data || jsonb_build_object(k.target_field, sv);
    UPDATE public.register_records SET data = nd WHERE id = tgt.id;
    tgt.data := nd;
    PERFORM public.log_audit_write('register_link_fill', 'register_record', tgt.id::text, jsonb_build_object(k.target_field, NULL),
              jsonb_build_object(k.target_field, sv), 'filled on pick in the ' || p_register_key || ' form', tgt.site_id, tgt.region_id);
    filled := filled || jsonb_build_object('field', k.target_field, 'value', sv);
  END LOOP;
  RETURN jsonb_build_object('filled', filled);
END $$;

ALTER FUNCTION public.register_link_fills_apply_pick(text, text, uuid, uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.register_link_fills_apply_pick(text, text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_link_fills_apply_pick(text, text, uuid, uuid) TO pmis_app;
