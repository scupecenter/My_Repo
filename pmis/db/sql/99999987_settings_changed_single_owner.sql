-- 99999987_settings_changed_single_owner
-- Mirror: db/sql/99999987_settings_changed_single_owner.sql (kept byte-identical).
-- NUMBERING: renumbered from 12731 on 2026-12-28: 12731 sorts before 4297 in
-- lexicographic migration order, and 4297 redefines the emit/trigger
-- functions, so a fresh database failed at 99950 with an ambiguous
-- automation_settings_changed_emit call. 99999987 sorts after every
-- migration that defines those functions.
--
-- settings_changed has ONE owner: this trigger family. Before this
-- migration only INSERT/UPDATE on the global `settings` table emitted;
-- DELETE (rollback / clear a layer) and every settings_scoped layer write
-- (system/project/user/device) emitted nothing, while the TypeScript
-- settings-engine door carried a second, broken emit (wrong
-- automation_emit_event signature, subject shape no flow matches, dedupe
-- bucketed by minute) -- removed in the same change. Occurrence keys are
-- now microsecond-stamped per row change, so a second save inside the same
-- minute (or a return to a previous value) is a new event, never swallowed
-- as a duplicate. The subject carries scope and operation; values never
-- enter the subject (a setting may hold a secret).

-- One owner, one signature: the 4297 five-argument emit is dropped so a
-- five-argument call can never resolve ambiguously between two owners.
DROP FUNCTION IF EXISTS public.automation_settings_changed_emit(text, jsonb, jsonb, text, text);
CREATE OR REPLACE FUNCTION automation_settings_changed_emit(p_key text, p_before jsonb, p_after jsonb,
  p_occurrence text DEFAULT NULL, p_reason text DEFAULT NULL,
  p_scope text DEFAULT 'global', p_op text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  changed text[]; occurrence text; subj jsonb;
BEGIN
  IF coalesce(p_key, '') !~ '^[a-z][a-z0-9_.-]{1,120}$' OR p_key = 'automation.orchestration' THEN
    RETURN jsonb_build_object('status', 'skipped', 'setting_key', p_key, 'fired', 0);
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RETURN jsonb_build_object('status', 'skipped', 'setting_key', p_key, 'fired', 0);
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN jsonb_build_object('status', 'off', 'setting_key', p_key, 'fired', 0);
  END IF;
  IF jsonb_typeof(p_before) = 'object' AND jsonb_typeof(p_after) = 'object' THEN
    SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO changed FROM (
      SELECT k FROM jsonb_object_keys(p_before) k WHERE (p_before -> k) IS DISTINCT FROM (p_after -> k)
      UNION
      SELECT k FROM jsonb_object_keys(p_after) k WHERE (p_before -> k) IS DISTINCT FROM (p_after -> k)) u;
  ELSE
    changed := ARRAY['value'];
  END IF;
  occurrence := coalesce(nullif(btrim(p_occurrence), ''),
    'settings:' || p_key || ':' || coalesce(p_scope, 'global') || ':'
      || floor(extract(epoch FROM clock_timestamp()) * 1000000)::bigint::text
      || ':' || md5(coalesce(p_before::text, '') || '->' || coalesce(p_after::text, '')));
  subj := jsonb_build_object('setting_key', p_key, 'changed_fields', to_jsonb(changed),
    'scope', coalesce(p_scope, 'global'), 'op', coalesce(p_op, 'update'),
    'actor_id', public.app_actor(), 'target', p_key, 'occurrence_key', occurrence,
    'label_en', 'Setting changed: ' || p_key, 'label_ar', 'تغيّر إعداد: ' || p_key, 'link', '/settings');
  PERFORM public.log_audit_write('automation_settings_changed', 'setting', p_key, NULL,
    subj - 'occurrence_key', coalesce(nullif(btrim(p_reason), ''), 'settings_changed event intake'));
  RETURN public.automation_emit_event('settings', 'settings_changed', subj, occurrence)
         || jsonb_build_object('setting_key', p_key, 'changed_fields', to_jsonb(changed), 'dedupe_key', occurrence);
END $$;

-- The emit door is trigger-internal (the SECURITY DEFINER trigger calls it
-- as the function owner); PUBLIC gets no EXECUTE on the new signature, so
-- the public-execute gate stays closed without an allowlist entry.
REVOKE EXECUTE ON FUNCTION public.automation_settings_changed_emit(text, jsonb, jsonb, text, text, text, text) FROM PUBLIC;

-- One trigger function for both settings tables. `settings` is the global
-- layer; `settings_scoped` carries system/project/user/device layers.
-- DELETE emits with the old value as before and NULL as after, so clearing
-- a layer (rollback) is visible to consumers exactly like a save.
CREATE OR REPLACE FUNCTION automation_settings_changed_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  row_key text; row_scope text; before_v jsonb; after_v jsonb;
  occ text; subj jsonb; changed text[]; res jsonb; emit_err text;
BEGIN
  IF coalesce(current_setting('app.automation_emit', true), '') = '1' THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.value IS NOT DISTINCT FROM NEW.value THEN RETURN NULL; END IF;
  row_key := coalesce(NEW.key, OLD.key);
  -- 12415 narrowing kept: a ui.features change confined to the Site Hub
  -- sub-menu names/scopes/default_scopes (rename/reorder of the list) is
  -- presentation only and emits no settings_changed event.
  IF row_key = 'ui.features' AND TG_OP = 'UPDATE' AND OLD.value IS NOT NULL
     AND (OLD.value #- '{sections,site_hub,names}'
                    #- '{sections,site_hub,scopes}'
                    #- '{sections,site_hub,default_scopes}')
         IS NOT DISTINCT FROM
         (NEW.value #- '{sections,site_hub,names}'
                    #- '{sections,site_hub,scopes}'
                    #- '{sections,site_hub,default_scopes}') THEN
    RETURN NULL;
  END IF;
  -- REL-21/SET-17: `settings` has no scope column; NEW.scope raises
  -- 'record "new" has no field "scope"' for every global save. Read it
  -- through to_jsonb (absent key -> NULL -> 'global'); DELETE uses OLD.
  row_scope := coalesce(to_jsonb(NEW) ->> 'scope', to_jsonb(OLD) ->> 'scope', 'global');
  before_v := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN OLD.value END;
  after_v := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN NEW.value END;
  occ := 'settings:' || row_key || ':' || row_scope || ':' || lower(TG_OP) || ':'
    || floor(extract(epoch FROM clock_timestamp()) * 1000000)::bigint::text
    || ':' || md5(coalesce(before_v::text, '') || '->' || coalesce(after_v::text, ''));
  -- The same subject the emit door builds (changed field names, never
  -- values), so a recorded retry dispatches exactly like the original.
  IF jsonb_typeof(before_v) = 'object' AND jsonb_typeof(after_v) = 'object' THEN
    SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO changed FROM (
      SELECT k FROM jsonb_object_keys(before_v) k WHERE (before_v -> k) IS DISTINCT FROM (after_v -> k)
      UNION
      SELECT k FROM jsonb_object_keys(after_v) k WHERE (before_v -> k) IS DISTINCT FROM (after_v -> k)) u;
  ELSE
    changed := ARRAY['value'];
  END IF;
  subj := jsonb_build_object('setting_key', row_key,
    'changed_fields', to_jsonb(changed), 'scope', row_scope, 'op', lower(TG_OP),
    'actor_id', public.app_actor(), 'target', row_key, 'occurrence_key', occ,
    'label_en', 'Setting changed: ' || row_key,
    'label_ar', 'تغيّر إعداد: ' || row_key, 'link', '/settings');
  BEGIN
    res := public.automation_settings_changed_emit(row_key, before_v, after_v,
      occ, NULL, row_scope, lower(TG_OP));
  EXCEPTION WHEN OTHERS THEN
    -- 12415: an emit failure is never swallowed into a warning alone; it
    -- is recorded as a pending outbox row under the settings occurrence
    -- key for the one drain retry, and if even that record cannot be
    -- written the error re-raises and the save rolls back with it. The
    -- orchestration key itself never emits, so a failure there re-raises
    -- rather than being recorded as an event.
    IF row_key = 'automation.orchestration' THEN RAISE; END IF;
    emit_err := SQLERRM;
    PERFORM public.site_hub_record_emit_failure(
      'settings', 'settings_changed', subj, occ, emit_err);
    RAISE WARNING 'automation settings_changed emit % recorded for retry: %',
      row_key, emit_err;
    RETURN NULL;
  END;
  IF jsonb_typeof(res -> 'errors') = 'array'
     AND jsonb_array_length(res -> 'errors') > 0 THEN
    PERFORM public.site_hub_record_emit_failure(
      'settings', 'settings_changed', subj, occ, (res -> 'errors')::text);
    RAISE WARNING 'automation settings_changed emit % consumer failure recorded for retry: %',
      row_key, res -> 'errors';
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS zz_automation_settings_changed ON public.settings;
CREATE TRIGGER zz_automation_settings_changed AFTER INSERT OR UPDATE OF value OR DELETE ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.automation_settings_changed_trg();

-- Fresh-install order: settings_scoped is created by 9152, which sorts
-- AFTER 99999987, so the scoped trigger is guarded here and re-asserted on
-- every deployment by db/sql/app_grants.sql (same carrier) once the
-- table exists. On an existing database it is created here as before.
DO $$ BEGIN
  IF to_regclass('public.settings_scoped') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS zz_automation_settings_changed_scoped ON public.settings_scoped';
    EXECUTE 'CREATE TRIGGER zz_automation_settings_changed_scoped AFTER INSERT OR UPDATE OF value OR DELETE ON public.settings_scoped FOR EACH ROW EXECUTE FUNCTION public.automation_settings_changed_trg()';
  END IF;
END $$;

-- The emit is called only by the definer trigger above; PUBLIC must not
-- execute it directly (public-execute gate). Ownership moves to
-- pmis_definer (when the role exists) so the definer trigger keeps
-- EXECUTE after the PUBLIC revoke.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.automation_settings_changed_emit(text, jsonb, jsonb, text, text, text, text) OWNER TO pmis_definer;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.automation_settings_changed_emit(text, jsonb, jsonb, text, text, text, text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT EXECUTE ON FUNCTION public.automation_settings_changed_emit(text, jsonb, jsonb, text, text, text, text) TO pmis_definer;
  END IF;
END $$;
