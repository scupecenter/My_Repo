-- Migration 1470 (ENG-10: locks with existing rights, migration, writer patches, 2 settings keys):
-- record and column locks for SITES, and record locks for DOCUMENT SLOTS, on the engine of 0565. Additive. OFF by default, per kind, in Settings.
--   1. entity_locks / entity_column_locks: the target_kind CHECK is widened ('site', 'document'; columns: 'site' only).
--   2. ent_lock_require: site = administer on sites in the site's region (wf_require_grant); document = administer in the slot's region for a task slot
--      (wf_require_grant) or on the slot's register in that region (reg_require_grant); a global slot needs administer in all regions.
--      ent_column_lock_set: a site column lock needs administer on sites in all regions (like an item column). System Admins pass every check.
--   3. ent_lock_enabled(kind), ent_lock_settings_json(), admin_save_entity_lock_setting(kind, enabled, reason, version): the two settings keys
--      locks.site.enabled and locks.document.enabled ({"enabled": bool, "version": n}), System Admin only, reason, If-Match, audit. Missing = off.
--      While a kind is off nothing is enforced and no new lock is taken; locks already recorded stay and apply again when it is switched on.
--   4. ent_lock_check returns at once while the kind is off. ent_lock_flatten flattens the identity and custom parts of a site patch into one object.
--   5. Writers patched in place (pg_get_functiondef, idempotent): site_save_custom, site_propose_change, site_propose_identity, site_admin_edit,
--      doc_attach_file, doc_withdraw_file, doc_mark_file, docs_file_move (source and target slot).
--   6. ent_lock_list also labels site and document locks and reports which of the two kinds is switched on (`enabled`), so the screens show the button only then.
-- No new table, no new grant on a table. The new functions follow the 0565 pattern (owner pmis_definer, EXECUTE for pmis_app only on the three setting/list functions).

-- 1. kinds
DO $$
BEGIN
  ALTER TABLE entity_locks DROP CONSTRAINT IF EXISTS entity_locks_target_kind_check;
  ALTER TABLE entity_locks ADD CONSTRAINT entity_locks_target_kind_check CHECK (target_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'site', 'document'));
  ALTER TABLE entity_column_locks DROP CONSTRAINT IF EXISTS entity_column_locks_target_kind_check;
  ALTER TABLE entity_column_locks ADD CONSTRAINT entity_column_locks_target_kind_check CHECK (target_kind IN ('wh_item', 'wh_movement', 'daily_plan_row', 'site'));
END $$;

-- 3. the settings
CREATE OR REPLACE FUNCTION ent_lock_enabled(p_kind text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'locks.' || p_kind || '.enabled'), false));
END $$;

CREATE OR REPLACE FUNCTION ent_lock_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (jsonb_build_object(
    'site', jsonb_build_object('enabled', public.ent_lock_enabled('site'),
      'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'locks.site.enabled'), 0),
      'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'locks.site.enabled'),
      'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'locks.site.enabled')),
    'document', jsonb_build_object('enabled', public.ent_lock_enabled('document'),
      'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'locks.document.enabled'), 0),
      'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'locks.document.enabled'),
      'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'locks.document.enabled'))));
END $$;

CREATE OR REPLACE FUNCTION admin_save_entity_lock_setting(p_kind text, p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; cur jsonb; v int; before jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'entity locks: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('site', 'document') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'not_in_list', 'site or document.'))));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/enabled', 'required', 'true or false.')))); END IF;
  k := 'locks.' || p_kind || '.enabled';
  PERFORM 1 FROM public.settings WHERE key = k FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = k;
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF coalesce((cur ->> 'enabled')::boolean, false) IS NOT DISTINCT FROM p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  before := jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES (k, jsonb_build_object('version', v + 1, 'enabled', p_enabled),
          'Locks for ' || p_kind || ' records (migration 1470): when on, a locked ' || p_kind || ' is read-only except for System Admins. Off by default.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('entity_lock_setting_update', 'setting', k, before, jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.ent_lock_settings_json() -> p_kind;
END $$;

-- 4. the check: returns at once while the kind is off; flatten helper for the site patches
CREATE OR REPLACE FUNCTION ent_lock_flatten(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  FROM jsonb_each(CASE WHEN jsonb_typeof(p) = 'object' THEN p ELSE '{}'::jsonb END) part,
       LATERAL jsonb_each(CASE WHEN part.key IN ('identity', 'custom') AND jsonb_typeof(part.value) = 'object' THEN part.value ELSE '{}'::jsonb END) e
$$;

CREATE OR REPLACE FUNCTION ent_lock_check(p_kind text, p_id uuid, p_data jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE hit text;
BEGIN
  -- the switch is read here and not through ent_lock_enabled(): a writer may run with no session (job, import), and that reader needs an actor
  IF p_kind IN ('site', 'document') AND NOT coalesce((SELECT (v.value ->> 'enabled')::boolean FROM public.settings v WHERE v.key = 'locks.' || p_kind || '.enabled'), false) THEN RETURN; END IF;
  IF public.app_user_is_system_admin(public.app_actor()) THEN RETURN; END IF;
  IF p_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL) THEN
    PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'This record is locked. Only a System Admin can change it, or it must be unlocked first.'));
  END IF;
  IF p_data IS NOT NULL AND jsonb_typeof(p_data) = 'object' THEN
    SELECT c.field_code INTO hit FROM public.entity_column_locks c
    WHERE c.target_kind = p_kind AND c.unlocked_at IS NULL AND p_data ? c.field_code LIMIT 1;
    IF hit IS NOT NULL THEN
      PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'The column "' || hit || '" is locked.',
        'errors', public.reg_err_item('/' || hit, 'register_locked', 'This column is locked.')));
    END IF;
  END IF;
END $$;

-- 2. rights: ent_lock_require and ent_column_lock_set are patched in place
DO $$
DECLARE def text; anchor text; branch text;
BEGIN
  def := pg_get_functiondef('public.ent_lock_require(text,uuid)'::regprocedure);
  IF position('''site''' IN def) = 0 THEN
    anchor := E'  ELSE\n    PERFORM public.wf_err(''validation_failed''';
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'ent_lock_require: the ELSE anchor was not found'; END IF;
    branch := E'  ELSIF p_kind = ''site'' THEN\n'
      || E'    IF NOT public.ent_lock_enabled(''site'') THEN PERFORM public.wf_err(''invalid_transition'', jsonb_build_object(''detail'', ''Locks for sites are switched off in Settings.'')); END IF;\n'
      || E'    SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_id;\n'
      || E'    IF NOT FOUND THEN PERFORM public.wf_err(''not_found'', jsonb_build_object(''detail'', ''The site does not exist.'')); END IF;\n'
      || E'    PERFORM public.wf_require_grant(reg, ''administer'');\n'
      || E'  ELSIF p_kind = ''document'' THEN\n'
      || E'    IF NOT public.ent_lock_enabled(''document'') THEN PERFORM public.wf_err(''invalid_transition'', jsonb_build_object(''detail'', ''Locks for documents are switched off in Settings.'')); END IF;\n'
      || E'    SELECT s.region_id, s.register_key, s.is_global INTO reg, rkey, isg FROM public.document_slots s WHERE s.id = p_id;\n'
      || E'    IF NOT FOUND THEN PERFORM public.wf_err(''not_found'', jsonb_build_object(''detail'', ''The document does not exist.'')); END IF;\n'
      || E'    IF reg IS NULL THEN\n'
      || E'      IF public.wf_actor_regions(''sites'', ''administer'') IS NOT NULL THEN PERFORM public.wf_err(''action_forbidden'', jsonb_build_object(''detail'', ''A lock on a document of no region needs administer in all regions.'')); END IF;\n'
      || E'    ELSIF rkey IS NOT NULL THEN PERFORM public.reg_require_grant(rkey, reg, ''administer'');\n'
      || E'    ELSE PERFORM public.wf_require_grant(reg, ''administer'');\n'
      || E'    END IF;\n';
    def := replace(def, anchor, branch || anchor);
    def := replace(def, 'DECLARE actor uuid := public.app_actor(); reg int;', 'DECLARE actor uuid := public.app_actor(); reg int; rkey text; isg boolean;');
    IF position('rkey text' IN def) = 0 THEN RAISE EXCEPTION 'ent_lock_require: the DECLARE anchor was not found'; END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ent_column_lock_set(text,text,boolean,text)'::regprocedure);
  IF position('''site''' IN def) = 0 THEN
    anchor := '''wh_item'', ''wh_movement'', ''daily_plan_row'')';
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'ent_column_lock_set: the kind list anchor was not found'; END IF;
    def := replace(def, anchor, '''wh_item'', ''wh_movement'', ''daily_plan_row'', ''site'')');
    anchor := E'  ELSE\n    IF NOT (public.app_user_is_system_admin(actor)';
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'ent_column_lock_set: the ELSE anchor was not found'; END IF;
    def := replace(def, anchor, E'  ELSIF p_kind = ''site'' THEN\n'
      || E'    IF NOT public.ent_lock_enabled(''site'') THEN PERFORM public.wf_err(''invalid_transition'', jsonb_build_object(''detail'', ''Locks for sites are switched off in Settings.'')); END IF;\n'
      || E'    IF public.wf_actor_regions(''sites'', ''administer'') IS NOT NULL THEN PERFORM public.wf_err(''action_forbidden'', jsonb_build_object(''detail'', ''A column lock covers every region: it needs administer in all regions.'')); END IF;\n'
      || anchor);
    EXECUTE def;
  END IF;
END $$;

-- 6. the lock list labels the two new kinds
CREATE OR REPLACE FUNCTION ent_lock_list(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'ent_lock_list: needs a signed-in actor or a signed job context' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (
  SELECT jsonb_build_object(
    'enabled', jsonb_build_object('site', public.ent_lock_enabled('site'), 'document', public.ent_lock_enabled('document')),
    'records', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.locked_at DESC) FROM (
      SELECT l.id::text AS id, l.target_kind AS kind, l.target_id::text AS target_id, l.reason, l.locked_at::text AS locked_at, u.display_name AS locked_by,
        CASE l.target_kind WHEN 'wh_item' THEN (SELECT i.item_code FROM public.warehouse_items i WHERE i.id = l.target_id)
          WHEN 'wh_movement' THEN (SELECT m.doc_no FROM public.wh_movements m WHERE m.id = l.target_id)
          WHEN 'daily_plan' THEN (SELECT p.plan_date::text FROM public.daily_plans p WHERE p.id = l.target_id)
          WHEN 'daily_plan_row' THEN (SELECT p.plan_date::text FROM public.daily_plan_rows r JOIN public.daily_plans p ON p.id = r.plan_id WHERE r.id = l.target_id)
          WHEN 'site' THEN (SELECT s.site_code FROM public.sites s WHERE s.id = l.target_id)
          WHEN 'document' THEN (SELECT dt.code || coalesce(' / ' || sl.candidate_label, '') FROM public.document_slots sl JOIN public.document_types dt ON dt.id = sl.doc_type_id WHERE sl.id = l.target_id) END AS label
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
      WHERE l.unlocked_at IS NULL AND (p_kind IS NULL OR l.target_kind = p_kind) ORDER BY l.locked_at DESC LIMIT 500) x), '[]'::jsonb),
    'columns', coalesce((SELECT jsonb_agg(to_jsonb(y) ORDER BY y.locked_at DESC) FROM (
      SELECT c.id::text AS id, c.target_kind AS kind, c.field_code AS field, c.reason, c.locked_at::text AS locked_at, u.display_name AS locked_by
      FROM public.entity_column_locks c LEFT JOIN public.users u ON u.id = c.locked_by
      WHERE c.unlocked_at IS NULL AND (p_kind IS NULL OR c.target_kind = p_kind) ORDER BY c.locked_at DESC LIMIT 500) y), '[]'::jsonb))
  );
END
$$;

-- 5. writers: one ent_lock_check line after BEGIN; patched in place, idempotent (the stored text is the base)
DO $$
DECLARE def text; spec record;
BEGIN
  FOR spec IN SELECT * FROM (VALUES
    ('public.site_save_custom(uuid,timestamptz,jsonb,text)', E'\n  PERFORM public.ent_lock_check(''site'', p_site, p_patch);'),
    ('public.site_propose_change(uuid,jsonb,text)',          E'\n  PERFORM public.ent_lock_check(''site'', p_site, p_patch);'),
    ('public.site_propose_identity(uuid,jsonb,text)',        E'\n  PERFORM public.ent_lock_check(''site'', p_site, p_identity);'),
    ('public.site_admin_edit(uuid,timestamptz,jsonb,text)',  E'\n  PERFORM public.ent_lock_check(''site'', p_site, public.ent_lock_flatten(p_patch));'),
    ('public.doc_attach_file(uuid,jsonb)',                   E'\n  PERFORM public.ent_lock_check(''document'', p_slot, NULL);'),
    ('public.doc_withdraw_file(uuid,uuid)',                  E'\n  PERFORM public.ent_lock_check(''document'', p_slot, NULL);'),
    ('public.doc_mark_file(uuid,boolean,boolean)',           E'\n  PERFORM public.ent_lock_check(''document'', (SELECT x.slot_id FROM public.document_files x WHERE x.id = p_file), NULL);'),
    ('public.docs_file_move(uuid,uuid,text)',                E'\n  PERFORM public.ent_lock_check(''document'', (SELECT x.slot_id FROM public.document_files x WHERE x.id = p_file), NULL);\n  PERFORM public.ent_lock_check(''document'', p_target, NULL);')
  ) v(fn, line) LOOP
    def := pg_get_functiondef(spec.fn::regprocedure);
    IF position('ent_lock_check' IN def) = 0 THEN
      IF position(E'\nBEGIN' IN def) = 0 THEN RAISE EXCEPTION '%: BEGIN not found', spec.fn; END IF;
      def := overlay(def PLACING E'\nBEGIN' || spec.line FROM position(E'\nBEGIN' IN def) FOR 6);
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  ALTER FUNCTION ent_lock_enabled(text) OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_entity_lock_setting(text, boolean, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_flatten(jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION ent_lock_enabled(text), ent_lock_settings_json(), admin_save_entity_lock_setting(text, boolean, text, integer), ent_lock_flatten(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION ent_lock_enabled(text), ent_lock_settings_json(), admin_save_entity_lock_setting(text, boolean, text, integer), ent_lock_flatten(jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ent_lock_settings_json(), admin_save_entity_lock_setting(text, boolean, text, integer) TO pmis_app;
  END IF;
END $$;
