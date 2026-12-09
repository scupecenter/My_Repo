-- 3952_config_versions: U-11, one version, draft and publish contract for configuration kinds that have none yet (and the shared panel behind it).
-- Mirror: db/sql/3952_config_versions.sql (kept identical to apps/api/prisma/migrations/3952_config_versions/migration.sql).
--   New table public.config_versions(id, kind, key, version, state, payload jsonb, reason, created_by, created_at, published_at).
--   state is draft, published or archived. A (kind, key) has at most one draft and at most one published version; versions count up from 1 and never change number.
--   A draft may be replaced; publishing archives the previous published version; a published or archived version is never edited; restore copies an old
--   version into a new draft. Nothing is deleted (the data reset keeps the table: it is configuration).
--   Doors (SECURITY DEFINER, owner pmis_definer, System Admin or admin.settings for every region, reason required, audited, If-Match on the head version):
--   admin_config_version_draft, admin_config_version_publish, admin_config_version_discard, admin_config_version_restore; reads config_version_catalogue,
--   config_version_list, config_version_get.
-- The typed version tables (document types, templates, saved views, workflow, DLP, baselines, field sets) are not moved or changed.
-- No new role and no new permission key. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.config_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_.]{1,60}$'),
  key          text NOT NULL CHECK (key ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$'),
  version      integer NOT NULL CHECK (version >= 1),
  state        text NOT NULL CHECK (state IN ('draft', 'published', 'archived')),
  payload      jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 1000000),
  reason       text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  created_by   uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CONSTRAINT config_versions_key UNIQUE (kind, key, version),
  CONSTRAINT config_versions_published_at CHECK ((state = 'draft') = (published_at IS NULL) OR state = 'archived')
);
CREATE UNIQUE INDEX IF NOT EXISTS config_versions_one_draft ON public.config_versions (kind, key) WHERE state = 'draft';
CREATE UNIQUE INDEX IF NOT EXISTS config_versions_one_published ON public.config_versions (kind, key) WHERE state = 'published';
COMMENT ON TABLE public.config_versions IS '3952: versions of configuration kinds without their own version table (U-11). Written only through the admin_config_version_* doors.';

-- A published or archived version never changes its payload or reason; published can only become archived; archived is final; a draft may be replaced or move on.
CREATE OR REPLACE FUNCTION public.config_versions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.kind <> OLD.kind OR NEW.key <> OLD.key OR NEW.version <> OLD.version THEN RAISE EXCEPTION 'config version identity cannot change' USING ERRCODE = 'check_violation'; END IF;
  IF OLD.state = 'archived' THEN RAISE EXCEPTION 'an archived config version is final' USING ERRCODE = 'check_violation'; END IF;
  IF OLD.state = 'published' AND (NEW.state <> 'archived' OR NEW.payload IS DISTINCT FROM OLD.payload OR NEW.reason <> OLD.reason) THEN
    RAISE EXCEPTION 'a published config version cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS config_versions_guard ON public.config_versions;
CREATE TRIGGER config_versions_guard BEFORE UPDATE ON public.config_versions FOR EACH ROW EXECUTE FUNCTION public.config_versions_guard();

ALTER TABLE public.config_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.config_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS config_versions_definer ON public.config_versions;
CREATE POLICY config_versions_definer ON public.config_versions TO pmis_definer USING (true) WITH CHECK (true);  -- only the definer functions below read or write it
GRANT SELECT, INSERT, UPDATE ON public.config_versions TO pmis_definer;
GRANT SELECT ON public.users TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON public.config_versions FROM pmis_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE ALL ON public.config_versions FROM sham_app; END IF;
END $$;

-- The shared validation: kind, key, the lock that serialises one (kind, key), and the If-Match on the head (highest) version. p_if_match null means any.
CREATE OR REPLACE FUNCTION public.config_version_check(p_kind text, p_key text, p_if_match integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE head integer;
BEGIN
  IF p_kind IS NULL OR p_kind !~ '^[a-z][a-z0-9_.]{1,60}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'Lowercase letters, digits, dots and underscores.')));
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'Letters, digits and . _ : -, at most 100.')));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('config_versions/' || p_kind || '/' || p_key, 0));
  SELECT coalesce(max(version), 0) INTO head FROM public.config_versions WHERE kind = p_kind AND key = p_key;
  IF p_if_match IS NOT NULL AND p_if_match <> head THEN PERFORM public.wf_err('precondition_failed'); END IF;
  RETURN head;
END $$;

-- Save the draft: the first save creates the next version number in state draft; later saves replace its payload (the number stays). Returns the draft.
CREATE OR REPLACE FUNCTION public.admin_config_version_draft(p_kind text, p_key text, p_payload jsonb, p_reason text, p_if_match integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE head integer; r public.config_versions;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' OR octet_length(p_payload::text) > 1000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/payload', 'invalid', 'A JSON object of at most 1 MB.')));
  END IF;
  head := public.config_version_check(p_kind, p_key, p_if_match);
  SELECT * INTO r FROM public.config_versions WHERE kind = p_kind AND key = p_key AND state = 'draft';
  IF FOUND THEN
    UPDATE public.config_versions SET payload = p_payload, reason = btrim(p_reason), created_by = public.app_actor(), created_at = now() WHERE id = r.id RETURNING * INTO r;
  ELSE
    INSERT INTO public.config_versions (kind, key, version, state, payload, reason, created_by) VALUES (p_kind, p_key, head + 1, 'draft', p_payload, btrim(p_reason), public.app_actor()) RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('config_version_draft', 'config_version', p_kind || '/' || p_key || '/' || r.version, NULL, jsonb_build_object('version', r.version, 'bytes', octet_length(p_payload::text)), btrim(p_reason));
  RETURN jsonb_build_object('kind', r.kind, 'key', r.key, 'version', r.version, 'state', r.state, 'head_version', r.version);
END $$;

-- Publish the draft: it becomes published, the previous published version becomes archived.
CREATE OR REPLACE FUNCTION public.admin_config_version_publish(p_kind text, p_key text, p_reason text, p_if_match integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE head integer; r public.config_versions; prev integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  head := public.config_version_check(p_kind, p_key, p_if_match);
  SELECT * INTO r FROM public.config_versions WHERE kind = p_kind AND key = p_key AND state = 'draft';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('what', 'draft')); END IF;
  UPDATE public.config_versions SET state = 'archived' WHERE kind = p_kind AND key = p_key AND state = 'published' RETURNING version INTO prev;
  UPDATE public.config_versions SET state = 'published', published_at = now() WHERE id = r.id;
  PERFORM public.log_audit_write('config_version_publish', 'config_version', p_kind || '/' || p_key || '/' || r.version, jsonb_build_object('previous', prev), jsonb_build_object('version', r.version), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'key', p_key, 'version', r.version, 'state', 'published', 'archived_version', prev, 'head_version', head);
END $$;

-- Discard the draft: it becomes archived (nothing is deleted).
CREATE OR REPLACE FUNCTION public.admin_config_version_discard(p_kind text, p_key text, p_reason text, p_if_match integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE head integer; r public.config_versions;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  head := public.config_version_check(p_kind, p_key, p_if_match);
  UPDATE public.config_versions SET state = 'archived' WHERE kind = p_kind AND key = p_key AND state = 'draft' RETURNING * INTO r;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('what', 'draft')); END IF;
  PERFORM public.log_audit_write('config_version_discard', 'config_version', p_kind || '/' || p_key || '/' || r.version, NULL, jsonb_build_object('version', r.version), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'key', p_key, 'version', r.version, 'state', 'archived', 'head_version', head);
END $$;

-- Restore: copy an older version into the draft (replacing a draft that is open). The old version itself is not touched.
CREATE OR REPLACE FUNCTION public.admin_config_version_restore(p_kind text, p_key text, p_version integer, p_reason text, p_if_match integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE head integer; src public.config_versions; r public.config_versions;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  head := public.config_version_check(p_kind, p_key, p_if_match);
  SELECT * INTO src FROM public.config_versions WHERE kind = p_kind AND key = p_key AND version = p_version;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('what', 'version')); END IF;
  SELECT * INTO r FROM public.config_versions WHERE kind = p_kind AND key = p_key AND state = 'draft';
  IF FOUND THEN
    UPDATE public.config_versions SET payload = src.payload, reason = btrim(p_reason), created_by = public.app_actor(), created_at = now() WHERE id = r.id RETURNING * INTO r;
  ELSE
    INSERT INTO public.config_versions (kind, key, version, state, payload, reason, created_by) VALUES (p_kind, p_key, head + 1, 'draft', src.payload, btrim(p_reason), public.app_actor()) RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('config_version_restore', 'config_version', p_kind || '/' || p_key || '/' || r.version, NULL, jsonb_build_object('version', r.version, 'from_version', p_version), btrim(p_reason));
  RETURN jsonb_build_object('kind', r.kind, 'key', r.key, 'version', r.version, 'state', r.state, 'from_version', p_version, 'head_version', r.version);
END $$;

-- Reads (System Admin or admin.settings): the catalogue (one row per kind and key), the versions of one key (no payload) and one version with its payload.
CREATE OR REPLACE FUNCTION public.config_version_catalogue(p_kind text DEFAULT NULL) RETURNS TABLE (kind text, key text, head_version integer, published_version integer, draft_version integer, changed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN QUERY
  SELECT c.kind, c.key, max(c.version), max(c.version) FILTER (WHERE c.state = 'published'), max(c.version) FILTER (WHERE c.state = 'draft'), max(coalesce(c.published_at, c.created_at))
    FROM public.config_versions c WHERE p_kind IS NULL OR c.kind = p_kind GROUP BY c.kind, c.key ORDER BY c.kind, c.key;
END $$;

CREATE OR REPLACE FUNCTION public.config_version_list(p_kind text, p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('kind', p_kind, 'key', p_key,
    'head_version', coalesce((SELECT max(c.version) FROM public.config_versions c WHERE c.kind = p_kind AND c.key = p_key), 0),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('version', c.version, 'state', c.state, 'reason', c.reason, 'created_at', c.created_at, 'published_at', c.published_at,
              'created_by', (SELECT u.display_name FROM public.users u WHERE u.id = c.created_by)) ORDER BY c.version DESC)
       FROM public.config_versions c WHERE c.kind = p_kind AND c.key = p_key), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.config_version_get(p_kind text, p_key text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT jsonb_build_object('kind', c.kind, 'key', c.key, 'version', c.version, 'state', c.state, 'reason', c.reason, 'created_at', c.created_at, 'published_at', c.published_at,
           'created_by', (SELECT u.display_name FROM public.users u WHERE u.id = c.created_by), 'payload', c.payload,
           'head_version', (SELECT max(h.version) FROM public.config_versions h WHERE h.kind = c.kind AND h.key = c.key))
    INTO r FROM public.config_versions c WHERE c.kind = p_kind AND c.key = p_key AND c.version = p_version;
  IF r IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('what', 'version')); END IF;
  RETURN r;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['config_version_check(text,text,integer)', 'admin_config_version_draft(text,text,jsonb,text,integer)', 'admin_config_version_publish(text,text,text,integer)',
    'admin_config_version_discard(text,text,text,integer)', 'admin_config_version_restore(text,text,integer,text,integer)', 'config_version_catalogue(text)',
    'config_version_list(text,text)', 'config_version_get(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_config_version_draft(text,text,jsonb,text,integer), public.admin_config_version_publish(text,text,text,integer),
      public.admin_config_version_discard(text,text,text,integer), public.admin_config_version_restore(text,text,integer,text,integer), public.config_version_catalogue(text),
      public.config_version_list(text,text), public.config_version_get(text,text,integer) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): config_versions is configuration, so KEEP (like alert_rules). data_reset_plan() is patched in place, first match only, idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''config_versions''' IN def) = 0 THEN
    IF position('''alert_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor alert_rules was not found'; END IF;
    def := regexp_replace(def, '''alert_rules''', '''alert_rules'', ''config_versions''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.config_versions TO pmis_reset_owner;
