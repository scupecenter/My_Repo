-- 4232 DAY1-8: the per-upload choice for a row that matches an EXISTING record. Additive: one column, three functions; imp_existing_mode and imp_upload_step patched in place.
-- Mirror: db/sql/4232_import_existing_upload_mode.sql (kept identical to this file).
--
-- ORDER. The mode of a row is, first match wins: (1) the choice made for THIS upload ("update", "skip" or "create", the upload form), (2) the mode of its register
-- (imports.existing_rows.registers, 4231), (3) the global default of the same setting. A row can still be overridden one by one in the preview (imp_set_row_action).
-- HOW. The choice rides in the transaction setting pmis.imp_existing, set only by imp_existing_pick (validated, local to the transaction), and read by imp_existing_mode.
-- The immediate staging sets it in the request's transaction; a background staging stores it on the upload (import_uploads.existing_mode, set by imp_upload_set_existing
-- while the upload runs) and imp_upload_step sets it again at the start of every step. No new permission and no new table: the column belongs to a definer-only table.

ALTER TABLE import_uploads ADD COLUMN IF NOT EXISTS existing_mode text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import_uploads_existing_mode_chk') THEN
    ALTER TABLE import_uploads ADD CONSTRAINT import_uploads_existing_mode_chk CHECK (existing_mode IS NULL OR existing_mode IN ('skip', 'update', 'create'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION imp_existing_mode(p_register text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; m text;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job, a named job such as import_batch_resume) for the background staging.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'imp_existing_mode: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  m := nullif(current_setting('pmis.imp_existing', true), '');
  IF m IN ('skip', 'update', 'create') THEN RETURN m; END IF;   -- the choice made for this upload
  SELECT value INTO v FROM public.settings WHERE key = 'imports.existing_rows';
  m := coalesce(v -> 'registers' ->> p_register, v ->> 'default', 'update');
  RETURN CASE WHEN m IN ('skip', 'create') THEN m ELSE 'update' END;
END $$;

-- The choice of the upload that is staged in this transaction (NULL or '' clears it).
CREATE OR REPLACE FUNCTION imp_existing_pick(p_mode text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_mode IS NOT NULL AND p_mode <> '' AND p_mode NOT IN ('skip', 'update', 'create') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/existing_rows', 'invalid', 'skip, update or create.')));
  END IF;
  PERFORM set_config('pmis.imp_existing', coalesce(p_mode, ''), true);
END $$;

-- The choice of a background upload: only its uploader, only while it runs.
CREATE OR REPLACE FUNCTION imp_upload_set_existing(p_upload uuid, p_mode text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.import_uploads%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('skip', 'update', 'create') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/existing_rows', 'invalid', 'skip, update or create.')));
  END IF;
  SELECT * INTO u FROM public.import_uploads WHERE id = p_upload FOR UPDATE;
  IF NOT FOUND OR u.actor_id <> public.app_actor() OR u.state <> 'running' THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The upload does not exist.')); END IF;
  UPDATE public.import_uploads SET existing_mode = p_mode WHERE id = p_upload;
END $$;

-- imp_upload_step: every step starts with the choice of its upload (patched in place from the stored text, asserted, idempotent).
DO $$
DECLARE def text; anchor text := 'IF u.state <> ''running'' THEN RETURN public.imp_upload_json(p_upload) -> ''progress''; END IF;';
BEGIN
  def := pg_get_functiondef('public.imp_upload_step(uuid,integer)'::regprocedure);
  IF position('pmis.imp_existing' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'imp_upload_step: the running check is not there to patch'; END IF;
    EXECUTE replace(def, anchor, anchor || E'\n  PERFORM set_config(''pmis.imp_existing'', coalesce(u.existing_mode, ''''), true);');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imp_existing_mode(text)', 'imp_existing_pick(text)', 'imp_upload_set_existing(uuid, text)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
