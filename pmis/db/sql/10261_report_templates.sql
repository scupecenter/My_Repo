-- 10261_report_templates (combined proposal v2, C1-2 — "Report definition templates", needs expansion).
-- Mirror: db/sql/10261_report_templates.sql (kept byte-identical).
--
-- WHAT THIS CHANGES. A report template is a complete saved report definition (screen, filter tree,
-- columns and order, layout, default format, schedule cadence, default recipients) a report is created
-- from in one click and edited before saving. Editing a template never changes the reports already
-- created from it — a report is re-applied only by an explicit re-apply — and every version of a
-- template is kept. Templates are shared at organisation, team or project scope, with one default
-- template per team or project.
--   Tables: report_templates (definition jsonb + version + owner + scope + status), report_template_versions
--   (every version kept, with who changed it and why), report_template_uses (template + version -> report,
--   so a template change can find the reports created from it), report_template_defaults (one default per
--   team / project scope).
--   Reads: report_templates_json (templates the caller may use, with their default flag), report_template_json
--   (one template with its definition), report_template_versions_json (version history), report_template_uses_json
--   (the reports created from a template), report_template_default_json (the default of a scope).
--   Writes (all audited, reason required): report_template_save (create / edit — a new version),
--   report_template_publish, report_template_archive (archive instead of delete: a template is never
--   deleted), report_template_instantiate (creates the report via sv_save and records the use),
--   report_template_reapply (re-applies a template version onto a report the caller owns, as a new view
--   version), report_template_set_default.
--   Gates: using a template needs only the right to read and build reports (the saved-view doors decide
--   whether the created report is allowed); managing templates needs the reports.manage_templates action
--   (saved-view managers and System Admins — the roles work binds the action name to roles). A template
--   of a scope the caller may not use is never listed.
--   Settings: none new — defaults live in report_template_defaults, read by report_template_default_json.
--   ADR 0016 section 7 listed definition templates as rejected; the approved combined proposal v2 (Dec 12)
--   builds them, so the ADR text is amended separately — this migration does not rewrite the ADR.
-- Additive, SAFE TO REPEAT. No table, grant, role or permission change outside the four tables below.

CREATE TABLE IF NOT EXISTS report_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  scope_type  text NOT NULL CHECK (scope_type IN ('organisation', 'team', 'project')),
  scope_key   text NOT NULL CHECK (char_length(btrim(scope_key)) BETWEEN 1 AND 120),
  definition  jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  owner_id    uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_by  uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  UNIQUE (scope_type, scope_key, name)
);
CREATE INDEX IF NOT EXISTS report_templates_scope ON report_templates (scope_type, scope_key, status);

CREATE TABLE IF NOT EXISTS report_template_versions (
  template_id uuid NOT NULL REFERENCES report_templates (id) ON UPDATE CASCADE ON DELETE CASCADE,
  version     integer NOT NULL CHECK (version >= 1),
  definition  jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  changed_by  uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  reason      text,
  PRIMARY KEY (template_id, version)
);

CREATE TABLE IF NOT EXISTS report_template_uses (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id      uuid NOT NULL REFERENCES report_templates (id) ON UPDATE CASCADE ON DELETE CASCADE,
  template_version integer NOT NULL CHECK (template_version >= 1),
  report_id        uuid NOT NULL REFERENCES saved_views (id) ON UPDATE CASCADE ON DELETE CASCADE,
  used_by          uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  used_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, report_id)
);
CREATE INDEX IF NOT EXISTS report_template_uses_report ON report_template_uses (report_id);

CREATE TABLE IF NOT EXISTS report_template_defaults (
  scope_type  text NOT NULL CHECK (scope_type IN ('team', 'project')),
  scope_key   text NOT NULL CHECK (char_length(btrim(scope_key)) BETWEEN 1 AND 120),
  template_id uuid NOT NULL REFERENCES report_templates (id) ON UPDATE CASCADE ON DELETE CASCADE,
  set_by      uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_type, scope_key)
);

ALTER TABLE report_templates ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
ALTER TABLE report_template_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_template_uses ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_template_defaults ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON report_templates, report_template_versions, report_template_uses, report_template_defaults TO pmis_definer;

-- The manage gate of templates (action reports.manage_templates): saved-view managers and System Admins.
CREATE OR REPLACE FUNCTION public.report_can_manage_templates() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL AND (public.sv_is_manager() OR public.app_actor_is_system_admin())
$$;

-- A template definition is valid when it is an object with only known keys, a register screen, a default
-- format the export understands, and a schedule cadence the scheduler understands. The filter tree itself
-- is validated by sv_save when the template is instantiated, so a template can never create an invalid view.
CREATE OR REPLACE FUNCTION public.report_template_definition_valid(p_definition jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT jsonb_typeof(p_definition) = 'object'
    AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(p_definition) k
                     WHERE k NOT IN ('screen_key', 'filters', 'columns', 'sort', 'layout', 'default_format', 'schedule', 'default_recipients'))
    AND (p_definition ->> 'screen_key') ~ '^register-[a-z][a-z0-9_-]{1,80}$'
    AND (p_definition ->> 'default_format' IS NULL OR (p_definition ->> 'default_format') IN ('xlsx', 'pdf'))
    AND (p_definition -> 'schedule' IS NULL OR jsonb_typeof(p_definition -> 'schedule') = 'object')
    AND ((p_definition -> 'schedule' ->> 'cadence') IS NULL OR (p_definition -> 'schedule' ->> 'cadence') IN ('daily', 'weekly', 'monthly'))
    AND (p_definition -> 'default_recipients' IS NULL OR jsonb_typeof(p_definition -> 'default_recipients') = 'array')
$$;

-- The templates the caller may use: published ones of every scope, plus drafts and archived ones for managers.
-- Each row carries whether it is the default of its scope.
CREATE OR REPLACE FUNCTION public.report_templates_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'scope_type', t.scope_type,
             'scope_key', t.scope_key, 'status', t.status, 'version', t.version, 'owner_id', t.owner_id,
             'is_default', EXISTS (SELECT 1 FROM public.report_template_defaults d
                                    WHERE d.template_id = t.id),
             'row_version', t.row_version,
             'definition', t.definition) ORDER BY t.scope_type, t.scope_key, t.name), '[]'::jsonb)
    FROM public.report_templates t
   WHERE t.status = 'published' OR public.report_can_manage_templates()
$$;

-- One template with its definition, for the preview and the instantiate step. A draft or archived template
-- is visible to managers only.
CREATE OR REPLACE FUNCTION public.report_template_json(p_template_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN t.id IS NULL THEN NULL
              WHEN t.status <> 'published' AND NOT public.report_can_manage_templates() THEN NULL
              ELSE jsonb_build_object('id', t.id, 'name', t.name, 'scope_type', t.scope_type, 'scope_key', t.scope_key,
                'status', t.status, 'version', t.version, 'owner_id', t.owner_id,
                'is_default', EXISTS (SELECT 1 FROM public.report_template_defaults d WHERE d.template_id = t.id),
                'row_version', t.row_version, 'definition', t.definition) END
    FROM public.report_templates t WHERE t.id = p_template_id
$$;

-- The version history of a template, newest first (managers only for drafts and archived templates).
CREATE OR REPLACE FUNCTION public.report_template_versions_json(p_template_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.report_templates t WHERE t.id = p_template_id
                               AND (t.status = 'published' OR public.report_can_manage_templates())) THEN '[]'::jsonb ELSE
    coalesce((SELECT jsonb_agg(jsonb_build_object('version', v.version, 'definition', v.definition,
                 'changed_by', v.changed_by, 'changed_at', v.changed_at, 'reason', v.reason) ORDER BY v.version DESC)
      FROM public.report_template_versions v WHERE v.template_id = p_template_id), '[]'::jsonb) END
$$;

-- The reports created from a template (only the ones the caller may read), with the version each was made from.
CREATE OR REPLACE FUNCTION public.report_template_uses_json(p_template_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('report_id', u.report_id, 'report_name', v.name,
             'template_version', u.template_version, 'used_by', u.used_by, 'used_at', u.used_at)
             ORDER BY u.used_at DESC), '[]'::jsonb)
    FROM public.report_template_uses u JOIN public.saved_views v ON v.id = u.report_id
   WHERE u.template_id = p_template_id AND public.sv_can_read(v.id, public.app_actor())
$$;

-- The default template of one scope (team or project), or NULL when the scope has none.
CREATE OR REPLACE FUNCTION public.report_template_default_json(p_scope_type text, p_scope_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'name', t.name, 'scope_type', t.scope_type, 'scope_key', t.scope_key,
           'status', t.status, 'version', t.version, 'owner_id', t.owner_id, 'is_default', true,
           'row_version', t.row_version, 'definition', t.definition)
    FROM public.report_template_defaults d JOIN public.report_templates t ON t.id = d.template_id
   WHERE d.scope_type = p_scope_type AND d.scope_key = p_scope_key AND t.status = 'published'
$$;

-- Creates or edits a template (manage gate, reason, If-Match on row_version for an existing template).
-- Every edit is a new version, kept in report_template_versions; the version number is the template's.
-- p_id NULL creates (as a draft); the definition is validated before anything is written.
CREATE OR REPLACE FUNCTION public.report_template_save(p_id uuid, p_name text, p_scope_type text, p_scope_key text, p_definition jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.report_templates%ROWTYPE; before jsonb;
BEGIN
  IF NOT public.report_can_manage_templates() THEN RAISE EXCEPTION 'report templates: managing templates needs reports.manage_templates' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope_type NOT IN ('organisation', 'team', 'project') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scope_type', 'code', 'invalid', 'message', 'organisation, team or project.')))); END IF;
  IF NOT public.report_template_definition_valid(p_definition) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/definition', 'code', 'invalid', 'message', 'A template needs a register screen, a known default format and a known schedule cadence.')))); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.report_templates (name, scope_type, scope_key, definition, status, owner_id, created_by, updated_by)
      VALUES (btrim(p_name), p_scope_type, btrim(p_scope_key), p_definition, 'draft', a, a, a) RETURNING * INTO t;
    INSERT INTO public.report_template_versions (template_id, version, definition, changed_by, reason)
      VALUES (t.id, 1, p_definition, a, btrim(p_reason));
    PERFORM public.log_audit_write('report_template_saved', 'report_template', t.id::text, NULL,
      jsonb_build_object('name', btrim(p_name), 'scope_type', p_scope_type, 'scope_key', btrim(p_scope_key), 'version', 1), btrim(p_reason));
  ELSE
    SELECT * INTO t FROM public.report_templates WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The template does not exist.')); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := jsonb_build_object('name', t.name, 'scope_type', t.scope_type, 'scope_key', t.scope_key, 'version', t.version, 'definition', t.definition);
    UPDATE public.report_templates SET name = btrim(p_name), scope_type = p_scope_type, scope_key = btrim(p_scope_key),
      definition = p_definition, version = version + 1, updated_at = now(), updated_by = a, row_version = row_version + 1
      WHERE id = p_id RETURNING * INTO t;
    INSERT INTO public.report_template_versions (template_id, version, definition, changed_by, reason)
      VALUES (t.id, t.version, p_definition, a, btrim(p_reason));
    PERFORM public.log_audit_write('report_template_saved', 'report_template', t.id::text, before,
      jsonb_build_object('name', btrim(p_name), 'scope_type', p_scope_type, 'scope_key', btrim(p_scope_key), 'version', t.version), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', t.id, 'name', t.name, 'scope_type', t.scope_type, 'scope_key', t.scope_key,
    'status', t.status, 'version', t.version, 'owner_id', t.owner_id,
    'is_default', EXISTS (SELECT 1 FROM public.report_template_defaults d WHERE d.template_id = t.id),
    'row_version', t.row_version, 'definition', t.definition);
EXCEPTION WHEN unique_violation THEN
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'duplicate', 'message', 'A template with this name already exists in this scope.'))));
END $$;

-- Publishes a draft template (manage gate, reason, audited). Only a published template can be instantiated.
CREATE OR REPLACE FUNCTION public.report_template_publish(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.report_templates%ROWTYPE;
BEGIN
  IF NOT public.report_can_manage_templates() THEN RAISE EXCEPTION 'report templates: managing templates needs reports.manage_templates' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.report_templates WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The template does not exist.')); END IF;
  IF t.status = 'archived' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'An archived template cannot be published again. Duplicate it instead.')))); END IF;
  UPDATE public.report_templates SET status = 'published', updated_at = now(), updated_by = public.app_actor(), row_version = row_version + 1 WHERE id = p_id RETURNING * INTO t;
  PERFORM public.log_audit_write('report_template_published', 'report_template', p_id::text,
    jsonb_build_object('status', 'draft'), jsonb_build_object('status', 'published'), btrim(p_reason));
  RETURN jsonb_build_object('id', t.id, 'name', t.name, 'scope_type', t.scope_type, 'scope_key', t.scope_key,
    'status', t.status, 'version', t.version, 'owner_id', t.owner_id,
    'is_default', EXISTS (SELECT 1 FROM public.report_template_defaults d WHERE d.template_id = t.id),
    'row_version', t.row_version, 'definition', t.definition);
END $$;

-- Archives a template (manage gate, reason, audited). A template is never deleted: reports created from it
-- keep working, and its versions stay readable. Archiving also clears it as a scope default.
CREATE OR REPLACE FUNCTION public.report_template_archive(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.report_templates%ROWTYPE;
BEGIN
  IF NOT public.report_can_manage_templates() THEN RAISE EXCEPTION 'report templates: managing templates needs reports.manage_templates' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.report_templates WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The template does not exist.')); END IF;
  UPDATE public.report_templates SET status = 'archived', updated_at = now(), updated_by = public.app_actor(), row_version = row_version + 1 WHERE id = p_id RETURNING * INTO t;
  DELETE FROM public.report_template_defaults WHERE template_id = p_id;
  PERFORM public.log_audit_write('report_template_archived', 'report_template', p_id::text,
    jsonb_build_object('status', t.status), jsonb_build_object('status', 'archived'), btrim(p_reason));
  RETURN jsonb_build_object('id', t.id, 'name', t.name, 'scope_type', t.scope_type, 'scope_key', t.scope_key,
    'status', t.status, 'version', t.version, 'owner_id', t.owner_id,
    'is_default', EXISTS (SELECT 1 FROM public.report_template_defaults d WHERE d.template_id = t.id),
    'row_version', t.row_version, 'definition', t.definition);
END $$;

-- Creates a report from a published template (reason, audited). The report is the caller's own saved view,
-- built by sv_save from the template definition, so the saved-view doors (module right, filter catalogue,
-- hidden fields) decide exactly what the caller may build — a template never widens what anyone gets.
-- The created report is recorded in report_template_uses with the template version it came from, and the
-- template's schedule and default recipients are returned so the caller can schedule it in one more step.
-- p_name NULL keeps the template name.
CREATE OR REPLACE FUNCTION public.report_template_instantiate(p_template_id uuid, p_name text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.report_templates%ROWTYPE; body jsonb; dto jsonb; rid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.report_templates WHERE id = p_template_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The template does not exist.')); END IF;
  IF t.status <> 'published' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'Only a published template can be used.')))); END IF;
  body := jsonb_build_object('screen_key', t.definition ->> 'screen_key',
    'name', coalesce(nullif(btrim(coalesce(p_name, '')), ''), t.name),
    'filters', coalesce(t.definition -> 'filters', '{}'::jsonb),
    'columns', coalesce(t.definition -> 'columns', '{}'::jsonb),
    'sort', coalesce(t.definition -> 'sort', '[]'::jsonb));
  SELECT public.sv_save(NULL::uuid, NULL::int, body, btrim(p_reason)) INTO dto;
  rid := (dto ->> 'id')::uuid;
  INSERT INTO public.report_template_uses (template_id, template_version, report_id, used_by)
    VALUES (t.id, t.version, rid, a) ON CONFLICT (template_id, report_id) DO UPDATE SET template_version = EXCLUDED.template_version, used_by = a, used_at = now();
  PERFORM public.log_audit_write('report_template_instantiated', 'report_template', t.id::text,
    jsonb_build_object('version', t.version), jsonb_build_object('report_id', rid, 'version', t.version), btrim(p_reason));
  RETURN jsonb_build_object('report', dto, 'template_id', t.id, 'template_version', t.version,
    'schedule', t.definition -> 'schedule', 'default_recipients', t.definition -> 'default_recipients',
    'default_format', t.definition ->> 'default_format');
END $$;

-- Re-applies a template version onto a report the caller owns (reason, audited): the report keeps its id and
-- its history, and gains a new view version from the template. Editing the template itself never touches
-- the reports made from it — only this explicit re-apply does.
CREATE OR REPLACE FUNCTION public.report_template_reapply(p_template_id uuid, p_version integer, p_report_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.report_templates%ROWTYPE; v public.report_template_versions%ROWTYPE;
        r public.saved_views%ROWTYPE; body jsonb; dto jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.report_templates WHERE id = p_template_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The template does not exist.')); END IF;
  SELECT * INTO v FROM public.report_template_versions WHERE template_id = p_template_id AND version = p_version;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'That version of the template does not exist.')); END IF;
  SELECT * INTO r FROM public.saved_views WHERE id = p_report_id;
  IF NOT FOUND OR NOT public.sv_can_read(p_report_id, a) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The report does not exist.')); END IF;
  IF r.owner_id <> a AND NOT public.report_can_manage_templates() THEN
    RAISE EXCEPTION 'report templates: only the owner or a template manager re-applies a template' USING ERRCODE = 'insufficient_privilege'; END IF;
  body := jsonb_build_object('screen_key', v.definition ->> 'screen_key', 'name', r.name,
    'filters', coalesce(v.definition -> 'filters', '{}'::jsonb),
    'columns', coalesce(v.definition -> 'columns', '{}'::jsonb),
    'sort', coalesce(v.definition -> 'sort', '[]'::jsonb));
  SELECT public.sv_save(p_report_id, r.version, body, btrim(p_reason)) INTO dto;
  INSERT INTO public.report_template_uses (template_id, template_version, report_id, used_by)
    VALUES (t.id, p_version, p_report_id, a)
    ON CONFLICT (template_id, report_id) DO UPDATE SET template_version = EXCLUDED.template_version, used_by = a, used_at = now();
  PERFORM public.log_audit_write('report_template_reapplied', 'report_template', t.id::text,
    jsonb_build_object('report_id', p_report_id, 'version', p_version), jsonb_build_object('report_id', p_report_id, 'version', p_version), btrim(p_reason));
  RETURN jsonb_build_object('report', dto, 'template_id', t.id, 'template_version', p_version,
    'schedule', v.definition -> 'schedule', 'default_recipients', v.definition -> 'default_recipients',
    'default_format', v.definition ->> 'default_format');
END $$;

-- Sets (or clears, with p_template_id NULL) the default template of a team or project scope (manage gate,
-- reason, audited). The default must be a published template of that same scope.
CREATE OR REPLACE FUNCTION public.report_template_set_default(p_scope_type text, p_scope_key text, p_template_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.report_templates%ROWTYPE; old uuid;
BEGIN
  IF NOT public.report_can_manage_templates() THEN RAISE EXCEPTION 'report templates: managing templates needs reports.manage_templates' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope_type NOT IN ('team', 'project') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scope_type', 'code', 'invalid', 'message', 'team or project.')))); END IF;
  SELECT template_id INTO old FROM public.report_template_defaults WHERE scope_type = p_scope_type AND scope_key = btrim(p_scope_key);
  IF p_template_id IS NULL THEN
    DELETE FROM public.report_template_defaults WHERE scope_type = p_scope_type AND scope_key = btrim(p_scope_key);
  ELSE
    SELECT * INTO t FROM public.report_templates WHERE id = p_template_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The template does not exist.')); END IF;
    IF t.status <> 'published' OR t.scope_type <> p_scope_type OR t.scope_key <> btrim(p_scope_key) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/template_id', 'code', 'invalid', 'message', 'The default must be a published template of this same scope.')))); END IF;
    INSERT INTO public.report_template_defaults (scope_type, scope_key, template_id, set_by)
      VALUES (p_scope_type, btrim(p_scope_key), p_template_id, public.app_actor())
      ON CONFLICT (scope_type, scope_key) DO UPDATE SET template_id = EXCLUDED.template_id, set_by = public.app_actor(), set_at = now();
  END IF;
  PERFORM public.log_audit_write('report_template_default_set', 'report_template', coalesce(p_template_id::text, ''),
    jsonb_build_object('scope_type', p_scope_type, 'scope_key', btrim(p_scope_key), 'template_id', old),
    jsonb_build_object('scope_type', p_scope_type, 'scope_key', btrim(p_scope_key), 'template_id', p_template_id), btrim(p_reason));
  RETURN jsonb_build_object('scope_type', p_scope_type, 'scope_key', btrim(p_scope_key), 'template_id', p_template_id);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_can_manage_templates()', 'report_template_definition_valid(jsonb)',
                           'report_templates_json()', 'report_template_json(uuid)', 'report_template_versions_json(uuid)',
                           'report_template_uses_json(uuid)', 'report_template_default_json(text,text)',
                           'report_template_save(uuid,text,text,text,jsonb,integer,text)',
                           'report_template_publish(uuid,text)', 'report_template_archive(uuid,text)',
                           'report_template_instantiate(uuid,text,text)',
                           'report_template_reapply(uuid,integer,uuid,text)',
                           'report_template_set_default(text,text,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): templates are configuration tied to reports (which are never deleted by
-- a reset except through their own rules), so KEEP, next to access_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_templates''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''report_templates'', ''report_template_versions'', ''report_template_uses'', ''report_template_defaults''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.report_templates, public.report_template_versions, public.report_template_uses, public.report_template_defaults TO pmis_reset_owner;
