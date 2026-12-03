-- 1254_link_repoint (LH-3, R3-18): physical re-pointing of links that still name a merged duplicate. Mirror: db/sql/1254_link_repoint.sql (kept byte-identical).
-- Decision relayed via Main, 17:41 EET: re-pointing with a dry-run preview and a per-change restore log, definer-only doors, no permission widening.
-- Read-time following (1001, 1900) stays as it is; this is the explicit, admin-run second step.
--   * link_repoint_log: one row per changed link (record, field, old target, new target, batch, who, when, restored). pmis_app has no grant on it: written and read only by the
--     definer doors below (owner pmis_definer). Kept by a data reset (a log).
--   * link_repoint_survivor(register, duplicate): follows triage_duplicate_of from a voided duplicate to the live record it was merged into (at most 5 hops, a cycle, a missing or
--     deleted record, or a chain that does not end in a live record of the same register gives NULL).
--   * link_repoint_candidates(register, duplicate): the CURRENT versions of non-voided records whose declared link field (register_links, all rows whose target is the register)
--     holds the duplicate. Older versions of a record are never rewritten.
--   * admin_link_repoint_preview(register, duplicate): dry run, writes nothing. admin_link_repoint_apply(register, duplicate, expected, reason): needs the count the preview showed, rewrites
--     only the link field of the current version (version + 1), logs each change and audits the batch. admin_link_repoint_restore(batch, reason): puts the old value back, per change,
--     only where the field still holds the new target (anything changed since is skipped and counted). admin_link_repoint_log(limit): the batches.
-- All doors: System Admin or an all-regions delegate of settings, with a reason (calc_require_admin, calc_require_reason). No role, permission key or existing grant changes.
CREATE TABLE IF NOT EXISTS link_repoint_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id        uuid NOT NULL,
  register_key    text NOT NULL,
  entity_id       uuid NOT NULL,
  record_id       uuid NOT NULL,
  field_code      text NOT NULL,
  target_register text NOT NULL,
  old_target      uuid NOT NULL,
  new_target      uuid NOT NULL,
  reason          text NOT NULL,
  done_by         uuid,
  done_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  restored_at     timestamptz,
  restored_by     uuid,
  restore_reason  text
);
CREATE INDEX IF NOT EXISTS link_repoint_log_batch_idx ON link_repoint_log (batch_id);
CREATE INDEX IF NOT EXISTS link_repoint_log_old_idx ON link_repoint_log (old_target);
REVOKE ALL ON link_repoint_log FROM PUBLIC;

CREATE OR REPLACE FUNCTION link_repoint_survivor(p_register text, p_duplicate uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.register_records; e uuid := p_duplicate; seen uuid[] := ARRAY[]::uuid[]; hop int := 0;
BEGIN
  LOOP
    EXIT WHEN hop > 5 OR e = ANY (seen);
    seen := seen || e;
    SELECT * INTO cur FROM public.register_records y WHERE y.register_key = p_register AND y.entity_id = e AND y.is_current ORDER BY y.version_no DESC LIMIT 1;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF cur.state <> 'voided' THEN
      IF hop > 0 THEN RETURN e; END IF;
      RETURN NULL;
    END IF;
    IF cur.triage_duplicate_of IS NULL THEN RETURN NULL; END IF;
    e := cur.triage_duplicate_of; hop := hop + 1;
  END LOOP;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION link_repoint_candidates(p_register text, p_duplicate uuid) RETURNS TABLE (record_id uuid, register_key text, entity_id uuid, field_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.id, r.register_key, r.entity_id, l.field_code
    FROM public.register_links l
    JOIN public.register_records r ON r.register_key = l.register_key AND r.is_current AND r.state <> 'voided' AND r.data ->> l.field_code = p_duplicate::text
   WHERE l.target_register = p_register
   ORDER BY r.register_key, r.entity_id, l.field_code
$$;

CREATE OR REPLACE FUNCTION admin_link_repoint_preview(p_register text, p_duplicate uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sv uuid; n integer; items jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_]{0,63}$' OR p_duplicate IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/duplicate', 'invalid', 'A register key and the id of the merged duplicate.'))));
  END IF;
  sv := public.link_repoint_survivor(p_register, p_duplicate);
  IF sv IS NULL THEN
    RETURN jsonb_build_object('duplicate', p_duplicate, 'register', p_register, 'survivor', NULL, 'ok', false, 'code', 'no_survivor', 'count', 0, 'items', '[]'::jsonb);
  END IF;
  SELECT count(*) INTO n FROM public.link_repoint_candidates(p_register, p_duplicate);
  SELECT coalesce(jsonb_agg(jsonb_build_object('register', c.register_key, 'entity_id', c.entity_id, 'record_id', c.record_id, 'field', c.field_code)), '[]'::jsonb)
    INTO items FROM (SELECT * FROM public.link_repoint_candidates(p_register, p_duplicate) LIMIT 200) c;
  RETURN jsonb_build_object('duplicate', p_duplicate, 'register', p_register, 'survivor', sv, 'ok', true, 'code', NULL, 'count', n, 'items', items);
END $$;

CREATE OR REPLACE FUNCTION admin_link_repoint_apply(p_register text, p_duplicate uuid, p_expected integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sv uuid; n integer := 0; c record; batch uuid := gen_random_uuid(); actor uuid := public.app_actor();
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_]{0,63}$' OR p_duplicate IS NULL OR p_expected IS NULL OR p_expected < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/duplicate', 'invalid', 'A register key, the merged duplicate and the count of the preview.'))));
  END IF;
  sv := public.link_repoint_survivor(p_register, p_duplicate);
  IF sv IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/duplicate', 'no_survivor', 'The record is not a merged duplicate with a live survivor.'))));
  END IF;
  PERFORM 1 FROM public.register_records r WHERE r.id IN (SELECT k.record_id FROM public.link_repoint_candidates(p_register, p_duplicate) k) ORDER BY r.id FOR UPDATE;
  SELECT count(*) INTO n FROM public.link_repoint_candidates(p_register, p_duplicate);
  IF n <> p_expected THEN PERFORM public.wf_err('precondition_failed'); END IF;
  FOR c IN SELECT * FROM public.link_repoint_candidates(p_register, p_duplicate) LOOP
    UPDATE public.register_records SET data = jsonb_set(data, ARRAY[c.field_code], to_jsonb(sv::text)), version = version + 1, updated_at = now()
     WHERE id = c.record_id AND data ->> c.field_code = p_duplicate::text;
    INSERT INTO public.link_repoint_log (batch_id, register_key, entity_id, record_id, field_code, target_register, old_target, new_target, reason, done_by)
    VALUES (batch, c.register_key, c.entity_id, c.record_id, c.field_code, p_register, p_duplicate, sv, btrim(p_reason), actor);
  END LOOP;
  PERFORM public.log_audit_write('link_repoint_apply', 'link_repoint', batch::text, NULL,
    jsonb_build_object('register', p_register, 'duplicate', p_duplicate, 'survivor', sv, 'changed', n), btrim(p_reason));
  RETURN jsonb_build_object('batch_id', batch, 'duplicate', p_duplicate, 'survivor', sv, 'changed', n);
END $$;

CREATE OR REPLACE FUNCTION admin_link_repoint_restore(p_batch uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c public.link_repoint_log; ok integer := 0; skipped integer := 0; actor uuid := public.app_actor();
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_batch IS NULL OR NOT EXISTS (SELECT 1 FROM public.link_repoint_log WHERE batch_id = p_batch) THEN PERFORM public.wf_err('not_found'); END IF;
  FOR c IN SELECT * FROM public.link_repoint_log WHERE batch_id = p_batch AND restored_at IS NULL ORDER BY done_at, id LOOP
    UPDATE public.register_records SET data = jsonb_set(data, ARRAY[c.field_code], to_jsonb(c.old_target::text)), version = version + 1, updated_at = now()
     WHERE id = c.record_id AND is_current AND data ->> c.field_code = c.new_target::text;
    IF FOUND THEN
      UPDATE public.link_repoint_log SET restored_at = clock_timestamp(), restored_by = actor, restore_reason = btrim(p_reason) WHERE id = c.id;
      ok := ok + 1;
    ELSE
      skipped := skipped + 1;
    END IF;
  END LOOP;
  PERFORM public.log_audit_write('link_repoint_restore', 'link_repoint', p_batch::text, NULL, jsonb_build_object('restored', ok, 'skipped', skipped), btrim(p_reason));
  RETURN jsonb_build_object('batch_id', p_batch, 'restored', ok, 'skipped', skipped);
END $$;

CREATE OR REPLACE FUNCTION admin_link_repoint_log(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  RETURN jsonb_build_object('batches', (SELECT coalesce(jsonb_agg(b ORDER BY b.done_at DESC), '[]'::jsonb) FROM (
    SELECT l.batch_id, min(l.done_at) AS done_at, min(l.done_by::text) AS done_by, min(l.target_register) AS register, min(l.old_target::text) AS duplicate, min(l.new_target::text) AS survivor,
           count(*)::integer AS changed, count(l.restored_at)::integer AS restored, min(l.reason) AS reason
      FROM public.link_repoint_log l GROUP BY l.batch_id ORDER BY min(l.done_at) DESC LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) b));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['link_repoint_survivor(text,uuid)', 'link_repoint_candidates(text,uuid)', 'admin_link_repoint_preview(text,uuid)', 'admin_link_repoint_apply(text,uuid,integer,text)',
    'admin_link_repoint_restore(uuid,text)', 'admin_link_repoint_log(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON link_repoint_log TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['admin_link_repoint_preview(text,uuid)', 'admin_link_repoint_apply(text,uuid,integer,text)', 'admin_link_repoint_restore(uuid,text)', 'admin_link_repoint_log(integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
    REVOKE ALL ON link_repoint_log FROM pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the log is a log (KEEP). data_reset_plan() is patched in place, once, and raises when the anchor is gone.
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''link_repoint_log''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    EXECUTE replace(def, anchor, anchor || ', ''link_repoint_log''');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.link_repoint_log TO pmis_reset_owner;
