-- 9563_import_recalculate_derivatives: after an import batch is applied, its derived (computed) values are recalculated and the result is audited.
-- Mirror: db/sql/9563_import_recalculate_derivatives.sql (kept identical to prisma/migrations/9563_import_recalculate_derivatives/migration.sql).
--
-- WHAT WAS ALREADY THERE (verified, not rebuilt): the template version check (an outdated or never-issued version is refused at staging, and the
-- header checksum must match), the import audit (import_batch_create and the per-row audit), and the undo of an applied batch (imp_undo_batch).
-- Computed register columns are filled by the register_records_computed trigger on every insert and every change of data, so a record written by
-- an import already carries fresh derived values; a value typed into a grey (derived) column of the file is never read.
-- WHAT WAS MISSING: no setting governed that recalculation, and nothing re-ran it for a whole applied batch or recorded that it ran. A derived
-- column added after the import, or a formula changed after it, left the imported records stale until their next save.
--
-- SETTING. `imports.recalculate_derivatives` = {"default": true, "external": false, "registers": {}}: recalculation after an internal import is
-- ON by default, per register it can be switched off, and an external import (a batch whose source is not an internal template or Master import)
-- is OFF by default until an admin switches it on. Changes only through admin_set_imp_recalculate_derivatives (reason, version, audit), like
-- imports.duplicate_rows (0432). The guarded-key triggers keep the setting unwritable by any other door.
-- RECALCULATION. imp_recalculate_batch_derivatives(batch) re-saves the data of the batch's applied register records, which fires the computed
-- trigger and refills every derived column from the imported inputs; it returns how many records were recalculated, or why it was skipped, and
-- audits `import_recalculate_derivatives`. A voided or superseded record is never touched. CALLER (AUTO-G13 completion): the
-- z_imp_recalculate_on_applied trigger below fires it in the same transaction whenever a batch becomes applied (synchronous submit/decide
-- and the background async runner both end in that status transition), so no applied batch waits for a manual call; the transition-only
-- WHEN makes it idempotent, and a recalculation failure is audited (import_recalculate_skipped) without failing the apply itself.
-- Additive: one setting, five functions, one trigger on import_batches; no table, column or permission change.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.recalculate_derivatives', '{"default": true, "external": false, "registers": {}}'::jsonb,
        '9563: recalculate derived (computed) values after an import batch is applied. Default for internal imports (on), external imports (off by default), and per register.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION imp_recalculate_derivatives_enabled(p_register text, p_external boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'imports.recalculate_derivatives';
  IF coalesce(p_external, false) AND coalesce((v ->> 'external')::boolean, false) IS NOT TRUE THEN RETURN false; END IF;
  IF p_register IS NOT NULL AND jsonb_typeof(v -> 'registers' -> p_register) = 'boolean' THEN
    RETURN (v -> 'registers' ->> p_register)::boolean;
  END IF;
  RETURN coalesce((v ->> 'default')::boolean, true);
END $$;

CREATE OR REPLACE FUNCTION imp_recalculate_derivatives_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; regs jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.recalculate_derivatives';
  SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) INTO regs
    FROM (SELECT e.key AS k, (e.value #>> '{}')::boolean AS v
            FROM jsonb_each(CASE WHEN jsonb_typeof(s.value -> 'registers') = 'object' THEN s.value -> 'registers' ELSE '{}'::jsonb END) e
            JOIN public.register_definitions rd ON rd.register_key = e.key
           WHERE jsonb_typeof(e.value) = 'boolean') q;
  RETURN jsonb_build_object(
    'default', coalesce((s.value ->> 'default')::boolean, true),
    'external', coalesce((s.value ->> 'external')::boolean, false),
    'registers', regs, 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('imports.recalculate_derivatives'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_imp_recalculate_derivatives(p_default boolean, p_external boolean, p_registers jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; e record; regs jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_default IS NULL OR p_external IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default', 'invalid', 'On or off.')));
  END IF;
  IF p_registers IS NULL OR jsonb_typeof(p_registers) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/registers', 'invalid', 'An object of register key to on or off.')));
  END IF;
  FOR e IN SELECT key, value FROM jsonb_each(p_registers) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = e.key) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/registers/' || e.key, 'unknown_register', 'This register does not exist.')));
    END IF;
    IF jsonb_typeof(e.value) <> 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/registers/' || e.key, 'invalid', 'On or off.')));
    END IF;
    regs := regs || jsonb_build_object(e.key, e.value);
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.recalculate_derivatives', '{"default": true, "external": false, "registers": {}}'::jsonb,
          '9563: recalculate derived values after an import.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.recalculate_derivatives' FOR UPDATE;
  cur := public.imp_recalculate_derivatives_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'default')::boolean = p_default AND (cur ->> 'external')::boolean = p_external AND cur -> 'registers' = regs THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These values are already set.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('default', p_default, 'external', p_external, 'registers', regs),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'imports.recalculate_derivatives';
  res := public.imp_recalculate_derivatives_json();
  PERFORM public.log_audit_write('imp_recalculate_derivatives_update', 'setting', 'imports.recalculate_derivatives',
    jsonb_build_object('default', cur -> 'default', 'external', cur -> 'external', 'registers', cur -> 'registers'),
    jsonb_build_object('default', res -> 'default', 'external', res -> 'external', 'registers', res -> 'registers'), btrim(p_reason));
  RETURN res;
END $$;

-- Recalculate the derived values of every applied register record of one batch. Internal sources are the template and Master imports;
-- any other source is external and needs the external switch. The re-save of `data` fires register_records_computed (0094), which refills
-- each computed column from the record's own inputs, so the file's grey columns can never win over the formula.
CREATE OR REPLACE FUNCTION imp_recalculate_batch_derivatives(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.import_batches%ROWTYPE; ext boolean; n int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO b FROM public.import_batches WHERE id = p_batch;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This import batch does not exist.')); END IF;
  ext := b.source NOT IN ('template', 'master_import');
  IF NOT public.imp_recalculate_derivatives_enabled(b.register_key, ext) THEN
    RETURN jsonb_build_object('batch_id', b.id, 'register_key', b.register_key, 'external', ext, 'recalculated', 0, 'skipped', true);
  END IF;
  UPDATE public.register_records rr SET data = rr.data
   WHERE rr.state <> 'voided' AND rr.is_current
     AND rr.id IN (SELECT r.register_record_id FROM public.import_batch_rows r
                    WHERE r.batch_id = b.id AND r.register_record_id IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('import_recalculate_derivatives', 'import_batch', b.id::text, NULL,
    jsonb_build_object('register_key', b.register_key, 'source', b.source, 'external', ext, 'recalculated', n), NULL);
  RETURN jsonb_build_object('batch_id', b.id, 'register_key', b.register_key, 'external', ext, 'recalculated', n, 'skipped', false);
END $$;

-- AUTO-G13 caller: recalculate automatically when a batch becomes applied. Best effort per batch: a failure never
-- rolls back the apply; it is audited so the stale batch is visible and the function can be re-run by hand (idempotent).
CREATE OR REPLACE FUNCTION imp_recalculate_on_applied() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  BEGIN
    PERFORM public.imp_recalculate_batch_derivatives(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      IF public.app_actor() IS NOT NULL THEN
        PERFORM public.log_audit_write('import_recalculate_skipped', 'import_batch', NEW.id::text, NULL,
          jsonb_build_object('register_key', NEW.register_key, 'source', NEW.source,
                             'error', left(coalesce(SQLERRM, ''), 200)), NULL);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS z_imp_recalculate_on_applied ON import_batches;
CREATE TRIGGER z_imp_recalculate_on_applied AFTER UPDATE OF status ON import_batches FOR EACH ROW
  WHEN (NEW.status = 'applied' AND OLD.status IS DISTINCT FROM 'applied')
  EXECUTE FUNCTION imp_recalculate_on_applied();

DROP TRIGGER IF EXISTS b_settings_imp_recalc ON settings;
DROP TRIGGER IF EXISTS b_settings_imp_recalc_update ON settings;
DROP TRIGGER IF EXISTS b_settings_imp_recalc_delete ON settings;
CREATE TRIGGER b_settings_imp_recalc BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.recalculate_derivatives') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imp_recalc_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.recalculate_derivatives' OR NEW.key = 'imports.recalculate_derivatives') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imp_recalc_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.recalculate_derivatives') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imp_recalculate_derivatives_enabled(text, boolean)', 'imp_recalculate_derivatives_json()',
                           'admin_set_imp_recalculate_derivatives(boolean, boolean, jsonb, text, integer)',
                           'imp_recalculate_batch_derivatives(uuid)', 'imp_recalculate_on_applied()'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
