-- 12236_ai48_settings_rollback_guard: final, server-derived ai48 settings doors.
-- Mirror: db/sql/12236_ai48_settings_rollback_guard.sql (kept identical to
-- prisma/migrations/12236_ai48_settings_rollback_guard/migration.sql).
-- Renumbered 2026-12-16 from 12233 (site_sign_logistics keeper in #2506;
-- 12234 ai_visual_inspection on main and 12235 ai48_tick_lock_wait in
-- #4026 skipped, so this guard still sorts after every ai48 core carrier
-- and after the 12235 late binding of the same doors).
--
-- WHY. The ai48 persisted core is carried by many carriers under their own
-- migration numbers, and migrations apply in lexicographic (LC_ALL=C) name
-- order, so the last definition of a redefined function wins. Migration
-- 12048 (#4015) hardened ai48_settings_save (advisory-lock serialised first
-- creation) and ai48_settings_rollback (the user/global/tenant layer identity
-- is server-derived before any history read, so a forged scope_id can never
-- select another user's history). The later-sorting carriers 12060, 12071,
-- 12072, 12073, 12074, 12076, 12079, 12081, 12089 and 12231 still carry the
-- older core: their rollback trusts the client-supplied scope_id, reads that
-- layer's history and copies the value into the caller's own layer through
-- save. This guard sorts after every one of them and restores the hardened
-- 12048 definitions verbatim as the final definitions. Idempotent
-- CREATE OR REPLACE only; no table, data or grant shape changes.
--
-- It also restores the final ai48_item_module as the complete union of
-- every definition that ever shipped: all ai48 carrier migrations on main
-- (12041, 12042, 12044, 12045, 12047, 12060, 12071, 12072, 12073, 12074,
-- 12076, 12079, 12081, 12087, 12089 and the last core carrier 12231), the
-- report22 items of 12048 (AI-03.01..16 and PLATREV-20/21/23/24/25/30 map
-- to reports) and the AI48_ITEM_MODULE map in ai-design48/persisted.ts,
-- which the database door must agree with. Each carrier redefined the
-- function with only its own items, so later definitions dropped earlier
-- mappings to the ELSE ai module and the module permission check was wrong
-- for those items. The union maps 123 items, no item to two modules, and
-- persisted.ts carries the same 123-item map.
--
-- Scope is always server-derived: app_actor() decides the user layer, the
-- shared global/tenant layers are the '' layer, and save keeps enforcing the
-- real permission grid (ai view for the user layer, admin.settings edit for
-- shared layers) with a mandatory reason and an audit row.

CREATE OR REPLACE FUNCTION public.ai48_settings_save(p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); old record; v int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'ai48: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION 'ai48: bad scope' USING ERRCODE = 'raise_exception'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN RAISE EXCEPTION 'ai48: reason required' USING ERRCODE = 'raise_exception'; END IF;
  IF p_scope = 'user' THEN
    sid := actor::text; -- server-derived, body scope_id is ignored for the user layer
    IF NOT public.app_has_permission(actor, 'ai', 'view'::"PermissionAction") THEN
      RAISE EXCEPTION 'ai48: view on ai required' USING ERRCODE = 'insufficient_privilege'; END IF;
  ELSIF NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'ai48: edit on admin.settings required for shared layers' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  -- Serialize first creation of this exact layer: SELECT ... FOR UPDATE locks
  -- nothing while the row is absent, so concurrent first saves could both
  -- compute version 1 and overwrite each other through ON CONFLICT.
  PERFORM pg_advisory_xact_lock(hashtext('ai48_settings:' || p_scope || ':' || sid || ':' || p_key));
  SELECT * INTO old FROM public.ai48_settings WHERE scope = p_scope AND scope_id = sid AND key = p_key FOR UPDATE;
  v := coalesce(old.version, 0) + 1;
  INSERT INTO public.ai48_settings (scope, scope_id, key, value, version, reason, updated_by, updated_at)
  VALUES (p_scope, sid, p_key, p_value, v, p_reason, actor, now())
  ON CONFLICT (scope, scope_id, key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version,
    reason = EXCLUDED.reason, updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO public.ai48_settings_history (scope, scope_id, key, value, version, reason, changed_by)
  VALUES (p_scope, sid, p_key, p_value, v, p_reason, actor);
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason, module_key, via)
  VALUES ('ai48_settings_save', 'ai48_setting', p_scope || ':' || sid || ':' || p_key, actor,
          CASE WHEN old IS NULL THEN NULL ELSE old.value END, p_value, p_reason, 'ai', 'api');
  RETURN jsonb_build_object('scope', p_scope, 'scope_id', sid, 'key', p_key, 'value', p_value, 'version', v);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_settings_rollback(p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); h record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'ai48: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION 'ai48: bad scope' USING ERRCODE = 'raise_exception'; END IF;
  -- Server-derived layer identity, enforced before any history read: a
  -- client-supplied scope_id must never select another user's history, or
  -- the save below would copy that value into the caller's own layer.
  IF p_scope = 'user' THEN sid := actor::text;
  ELSIF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  SELECT * INTO h FROM public.ai48_settings_history
   WHERE scope = p_scope AND scope_id = sid AND key = p_key AND version = p_to_version
   ORDER BY id DESC LIMIT 1;
  IF h IS NULL THEN RAISE EXCEPTION 'ai48: no such settings version' USING ERRCODE = 'raise_exception'; END IF;
  RETURN public.ai48_settings_save(p_scope, sid, p_key, h.value, p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_item_module(p_item text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE
  WHEN p_item IN ('AI-04.01','AI-04.02','AI-04.03','AI-04.04','AI-04.05','AI-04.06','AI-04.07','AI-08.01','AI-08.02','APPROVED-12','MOB-04','MOB-08','MOB-18','SYS-08') THEN 'quality'
  WHEN p_item IN ('AI-06.01','AI-06.02','AI-06.03','AI-06.04','AI-06.05','AI-06.06','QAL-28') THEN 'library'
  WHEN p_item IN ('AI-08.03','AI-08.04','APPROVED-33') THEN 'rf_design'
  WHEN p_item IN ('AI-08.05','APPROVED-18','APPROVED-34','APPROVED-35') THEN 'sites'
  WHEN p_item IN ('AI-09.02','AI-09.03','AI-09.04','AI-09.05','APPROVED-04','APPROVED-16','PLC-072','PLC-073') THEN 'risks'
  WHEN p_item = 'AI-10.02' THEN 'procurement'
  WHEN p_item IN ('AI-03.01','AI-03.02','AI-03.03','AI-03.04','AI-03.05','AI-03.06','AI-03.07','AI-03.08','AI-03.09','AI-03.10','AI-03.11','AI-03.12','AI-03.13','AI-03.14','AI-03.15','AI-03.16','AI-03.17','APPROVED38-14','APPROVED38-19','APPROVED38-30','APPROVED38-31','MOB-06','MOB-07','PLATREV-20','PLATREV-21','PLATREV-23','PLATREV-24','PLATREV-25','PLATREV-30','QAL-08') THEN 'reports'
  WHEN p_item IN ('AI-01.08','AI-10.04','APPROVED-08','APPROVED-25','QAL-25','SURF-04','SYS-11') THEN 'audit'
  WHEN p_item IN ('AI-07.01','APPROVED38-29','PLATREV-14','PLATREV-17') THEN 'meetings'
  WHEN p_item IN ('AI-07.02','AI-07.03','AI-07.04','AI-07.05') THEN 'mail.self'
  WHEN p_item IN ('AI-13.10','MOB-11','MOB-13') THEN 'messages'
  WHEN p_item IN ('AI-14.07','AI-14.10','MOB-12','MOB-14','MOB-16','PLATREV-26','SEC-06','SURF-09') THEN 'admin.settings'
  WHEN p_item IN ('PLC-029','PLC-030') THEN 'deliverables'
  WHEN p_item IN ('PLC-031','PLC-032','PLC-033') THEN 'task_definitions'
  WHEN p_item IN ('PLC-034','PLC-035','PLC-036') THEN 'baseline'
  WHEN p_item IN ('APPROVED38-28','PLC-037') THEN 'change_control'
  WHEN p_item IN ('PLC-038','PLC-039','PLC-040') THEN 'workflow_versions'
  WHEN p_item = 'APPROVED38-26' THEN 'readiness'
  WHEN p_item = 'APPROVED38-27' THEN 'warehouse'
  WHEN p_item IN ('AI-10.03','APPROVED38-32') THEN 'contractors'
  WHEN p_item IN ('AI-10.05','AI-13.09','APPROVED38-20') THEN 'approvals'
  WHEN p_item = 'AI-13.06' THEN 'templates'
  WHEN p_item = 'PLATREV-08' THEN 'my_work'
  WHEN p_item IN ('APPROVED38-01','APPROVED38-13') THEN 'dashboard'
  WHEN p_item IN ('APPROVED38-02','APPROVED38-22') THEN 'benefits_realization'
  WHEN p_item IN ('AI-10.01','APPROVED38-09') THEN 'invoices'
  WHEN p_item = 'APPROVED38-17' THEN 'issues'
  WHEN p_item = 'APPROVED38-36' THEN 'lessons_learned'
  ELSE 'ai' END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.ai48_item_module(text)',
    'public.ai48_settings_save(text,text,text,jsonb,text)',
    'public.ai48_settings_rollback(text,text,text,integer,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
