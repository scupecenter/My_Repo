-- 9578_integration_edi (contract 0.15.9578, ERP linkage PR-A part 10): data-defined EDI templates, the attachment
-- channel, and the one generic REST/JSON template every new link starts from.
-- Mirror: db/sql/9578_integration_edi.sql (kept byte-identical).
--
--   1. integration_edi_templates: the template is DATA, not code - direction, format (json, csv, fixed, xml,
--      edifact) and the spec document (envelope and segment/field definitions) the API's EDI engine renders and
--      parses with. integration_links.edi_template references the code. Certified per-ERP packs ship later as more
--      rows of this same table. The seed below is the generic REST/JSON template (the 9574 envelope).
--   2. integration_attachments: the attachment channel - which file of a record crossed which link, in which
--      direction. The file itself stays in the record's own file store; this row is the crossing log. Mixed in the
--      reset, with its record. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS integration_edi_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_-]{2,39}$'),
  label       text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  direction   text NOT NULL DEFAULT 'both' CHECK (direction IN ('in', 'out', 'both')),
  format      text NOT NULL DEFAULT 'json' CHECK (format IN ('json', 'csv', 'fixed', 'xml', 'edifact')),
  spec        jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(spec) = 'object'),
  enabled     boolean NOT NULL DEFAULT true,
  row_version integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
ALTER TABLE integration_edi_templates ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

CREATE TABLE IF NOT EXISTS integration_attachments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id    uuid NOT NULL REFERENCES integration_links (id) ON UPDATE CASCADE,
  record_id  uuid NOT NULL REFERENCES register_records (id) ON UPDATE CASCADE ON DELETE CASCADE,
  file_id    uuid NOT NULL,
  direction  text NOT NULL CHECK (direction IN ('in', 'out')),
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_attachments_link ON integration_attachments (link_id, at DESC);
CREATE INDEX IF NOT EXISTS integration_attachments_record ON integration_attachments (record_id);
ALTER TABLE integration_attachments ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

GRANT SELECT, INSERT, UPDATE ON integration_edi_templates, integration_attachments TO pmis_definer;
GRANT SELECT, UPDATE ON integration_edi_templates TO pmis_reset_owner;
GRANT SELECT, UPDATE, DELETE ON integration_attachments TO pmis_reset_owner;
REVOKE ALL ON integration_edi_templates, integration_attachments FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_edi_templates, integration_attachments FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_edi_templates, integration_attachments FROM sham_app'; END IF;
END $$;

-- The generic REST/JSON template: the 9574 envelope, field names exactly as the build door emits them. Certified
-- per-ERP packs arrive later as more rows; this one is the default every new link can start from.
INSERT INTO public.integration_edi_templates (code, label, direction, format, spec)
SELECT 'generic_rest_json', 'Generic REST/JSON', 'both', 'json', jsonb_build_object(
  'envelope', jsonb_build_array('delivery_id', 'link', 'contract', 'op', 'register_key', 'record_id', 'entity_id', 'record_type', 'occurred_at', 'data', 'change'),
  'data_flat', false, 'nulls', 'omit', 'charset', 'utf-8')
WHERE NOT EXISTS (SELECT 1 FROM public.integration_edi_templates t WHERE t.code = 'generic_rest_json');

-- Doors: template list (admin read), whole save (admin edit, If-Match on row_version), archive.
CREATE OR REPLACE FUNCTION public.integration_edi_templates_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('templates', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'code', t.code, 'label', t.label, 'direction', t.direction, 'format', t.format, 'spec', t.spec,
      'enabled', t.enabled, 'row_version', t.row_version, 'archived_at', t.archived_at) ORDER BY t.code)
    FROM public.integration_edi_templates t), '[]'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_integration_edi_template(p_id uuid, p_code text, p_label text, p_direction text, p_format text,
  p_spec jsonb, p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_edi_templates%ROWTYPE; nid uuid;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_code, '') !~ '^[a-z][a-z0-9_-]{2,39}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'lower snake code, 3-40 chars.'))));
  END IF;
  IF coalesce(p_direction, 'both') NOT IN ('in', 'out', 'both') OR coalesce(p_format, 'json') NOT IN ('json', 'csv', 'fixed', 'xml', 'edifact') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/format', 'code', 'invalid', 'message', 'direction in/out/both, format json/csv/fixed/xml/edifact.'))));
  END IF;
  IF jsonb_typeof(coalesce(p_spec, '{}')) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/spec', 'code', 'invalid', 'message', 'the spec is an object.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.integration_edi_templates (code, label, direction, format, spec, enabled, created_at, updated_at)
    VALUES (p_code, btrim(p_label), coalesce(p_direction, 'both'), coalesce(p_format, 'json'), coalesce(p_spec, '{}'), coalesce(p_enabled, true), now(), now())
    RETURNING id INTO nid;
    PERFORM public.log_audit_write('integration_edi_template_saved', 'integration_edi_template', nid::text, NULL,
      to_jsonb((SELECT t FROM public.integration_edi_templates t WHERE t.id = nid)), btrim(p_reason));
    RETURN jsonb_build_object('id', nid, 'row_version', 1);
  END IF;
  SELECT * INTO cur FROM public.integration_edi_templates WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NULL OR p_version <> cur.row_version THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_edi_templates SET code = p_code, label = btrim(p_label), direction = coalesce(p_direction, 'both'),
    format = coalesce(p_format, 'json'), spec = coalesce(p_spec, '{}'), enabled = coalesce(p_enabled, true),
    row_version = row_version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('integration_edi_template_saved', 'integration_edi_template', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT t FROM public.integration_edi_templates t WHERE t.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'row_version', cur.row_version + 1);
END $$;

CREATE OR REPLACE FUNCTION public.admin_archive_integration_edi_template(p_id uuid, p_archived boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_edi_templates%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.integration_edi_templates WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_archived AND EXISTS (SELECT 1 FROM public.integration_links l WHERE l.edi_template = cur.code AND l.archived_at IS NULL) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'A live link still names this template.'));
  END IF;
  UPDATE public.integration_edi_templates SET archived_at = CASE WHEN p_archived THEN now() ELSE NULL END, row_version = row_version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('integration_edi_template_archived', 'integration_edi_template', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT t FROM public.integration_edi_templates t WHERE t.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'archived', p_archived);
END $$;

-- The attachment channel: log that a file of a record crossed a link. The link's attach switch and direction rule.
CREATE OR REPLACE FUNCTION public.integration_attachment_log(p_link uuid, p_record uuid, p_file uuid, p_direction text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.integration_links%ROWTYPE; nid uuid;
BEGIN
  -- grant-gate: internal. Logs one attachment link for the gated EDI doors of 9578; no screen door calls it.
  SELECT * INTO l FROM public.integration_links WHERE id = p_link AND archived_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce((l.attach ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/attach', 'code', 'disabled', 'message', 'the attachment channel of this link is off.'))));
  END IF;
  IF coalesce(l.attach ->> 'direction', 'both') NOT IN ('both', p_direction) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/direction', 'code', 'invalid', 'message', 'the link does not allow this direction.'))));
  END IF;
  INSERT INTO public.integration_attachments (link_id, record_id, file_id, direction)
  VALUES (p_link, p_record, p_file, p_direction) RETURNING id INTO nid;
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION public.integration_attachments_json(p_link uuid, p_record uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('attachments', coalesce((SELECT jsonb_agg(row) FROM (
    SELECT jsonb_build_object('id', x.id, 'link_id', x.link_id, 'record_id', x.record_id, 'file_id', x.file_id,
      'direction', x.direction, 'at', x.at) AS row
    FROM public.integration_attachments x
    WHERE (p_link IS NULL OR x.link_id = p_link) AND (p_record IS NULL OR x.record_id = p_record)
    ORDER BY x.at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]'));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_edi_templates_json()', 'admin_save_integration_edi_template(uuid,text,text,text,text,jsonb,boolean,text,integer)',
    'admin_archive_integration_edi_template(uuid,boolean,text)', 'integration_attachment_log(uuid,uuid,uuid,text)', 'integration_attachments_json(uuid,uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_edi_templates_json()', 'admin_save_integration_edi_template(uuid,text,text,text,text,jsonb,boolean,text,integer)',
      'admin_archive_integration_edi_template(uuid,boolean,text)', 'integration_attachment_log(uuid,uuid,uuid,text)', 'integration_attachments_json(uuid,uuid,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0152): templates are configuration (KEEP, configuration anchor), attachments are MIXED with the record.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_edi_templates''' IN def) = 0 THEN
    IF position('''marketplace_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: configuration anchor was not found'; END IF;
    def := replace(def, '''marketplace_requests''', '''marketplace_requests'', ''integration_edi_templates''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_attachments''' IN def) = 0 THEN
    IF position('(''team_scope_checks''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: team_scope_checks tuple anchor was not found'; END IF;
    def := replace(def, '(''team_scope_checks''',
      '(''integration_attachments'', ''mixed'', ''*'', ''(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)''), (''team_scope_checks''');
    EXECUTE def;
  END IF;
END $$;

-- The delete order lives in the ord array of data_reset_core (0152), not in data_reset_plan; the anchor pair is inserted there by
-- 9571, which applies first. Patched on the stored function text (3822 pattern): only the overload with the table list is edited.
DO $$
DECLARE r record; def text; marker text := '''integration_record_refs'', ''integration_field_provenance'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''integration_attachments''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''integration_attachments'', ''integration_record_refs'', ''integration_field_provenance'',');
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the integration_record_refs delete-order anchor was not found'; END IF;
END $$;
