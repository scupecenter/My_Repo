-- 202701021329_mail_templates (contract 0.15.12418): editable email templates, one per mail kind, inside the
-- central notification unit's mail channel. Mirror: db/sql/202701021329_mail_templates.sql (kept byte-identical).
--
-- A template wraps the subject and body the sending module composed: {{subject}}, {{body}}, {{kind}} and
-- {{app_url}} are the placeholders (the one template engine, migration 10900). Every seeded template is
-- exactly {{subject}} / {{body}} and enabled, so behaviour is unchanged until an admin edits one in
-- Settings > Alerts > Mail; the edit then applies to every mail of that kind sent afterwards, with no
-- code change and no restart. The body template must keep {{body}} (checked by the API door), so a
-- secret link inside the composed body can never be edited away. Doors are admin.settings with a reason,
-- version-checked and audited; the runtime read (mail_template_for) returns only an enabled template and
-- carries no secret. No new permission key or role.

CREATE TABLE IF NOT EXISTS mail_templates (
  kind text PRIMARY KEY CHECK (kind ~ '^[a-z][a-z0-9_.]{1,59}$'),
  enabled boolean NOT NULL DEFAULT true,
  subject_template text NOT NULL DEFAULT '{{subject}}' CHECK (char_length(subject_template) BETWEEN 1 AND 300),
  body_template text NOT NULL DEFAULT '{{body}}' CHECK (char_length(body_template) BETWEEN 1 AND 4000),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO mail_templates (kind) VALUES
  ('identity.user_invitation'), ('identity.password_reset'), ('identity.password_reset_done'),
  ('identity.new_device_code'), ('connect.external_invite'), ('connect.external_digest'),
  ('export_ready'), ('mail.test'), ('security_alert'), ('notification'),
  ('identity.security_notice'), ('identity.assignment_request'), ('outbound.event'), ('outbound.test')
ON CONFLICT (kind) DO NOTHING;
REVOKE ALL ON mail_templates FROM PUBLIC;
ALTER TABLE mail_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_templates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON mail_templates;
CREATE POLICY rls_definer ON mail_templates TO sham_definer, sham_reset_owner USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION mail_template_json(p_kind text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('kind', t.kind, 'enabled', t.enabled,
    'subject_template', t.subject_template, 'body_template', t.body_template,
    'version', t.version, 'updated_at', t.updated_at, 'updated_by', t.updated_by)
  FROM public.mail_templates t WHERE t.kind = p_kind
$$;

CREATE OR REPLACE FUNCTION admin_mail_templates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.mail_template_json(t.kind) ORDER BY t.kind) FROM public.mail_templates t), '[]'::jsonb));
END $$;

-- The runtime read: the mail worker asks for the enabled template of the kind it is about to send.
-- grant-gate: reviewed internal door; templates hold no secret and the answer is the admin's own text.
CREATE OR REPLACE FUNCTION mail_template_for(p_kind text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('subject_template', t.subject_template, 'body_template', t.body_template)
  FROM public.mail_templates t
  WHERE t.enabled AND (t.kind = p_kind OR (t.kind = 'notification' AND p_kind LIKE 'notification.%'))
  ORDER BY (t.kind = p_kind) DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION admin_save_mail_template(p_kind text, p_enabled boolean, p_subject text,
  p_body text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.mail_templates; errs jsonb := '[]'::jsonb; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.mail_templates WHERE kind = p_kind FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF coalesce(btrim(p_subject), '') = '' OR char_length(p_subject) > 300 THEN
    errs := errs || public.reg_err_item('/subject_template', 'invalid', 'A subject template of 1 to 300 characters.');
  END IF;
  IF coalesce(btrim(p_body), '') = '' OR char_length(p_body) > 4000 THEN
    errs := errs || public.reg_err_item('/body_template', 'invalid', 'A body template of 1 to 4000 characters.');
  ELSIF position('{{body}}' IN p_body) = 0 THEN
    errs := errs || public.reg_err_item('/body_template', 'invalid', 'The body template must keep {{body}} so the composed mail (and any secret link in it) is never lost.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.mail_template_json(p_kind);
  UPDATE public.mail_templates SET enabled = p_enabled, subject_template = p_subject, body_template = p_body,
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE kind = p_kind;
  PERFORM public.log_audit_write('mail_template_save', 'mail_template', p_kind, before,
    public.mail_template_json(p_kind), btrim(p_reason));
  RETURN public.mail_template_json(p_kind);
END $$;

CREATE OR REPLACE FUNCTION admin_reset_mail_template(p_kind text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.mail_templates; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.mail_templates WHERE kind = p_kind FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.mail_template_json(p_kind);
  UPDATE public.mail_templates SET enabled = true, subject_template = '{{subject}}', body_template = '{{body}}',
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE kind = p_kind;
  PERFORM public.log_audit_write('mail_template_reset', 'mail_template', p_kind, before,
    public.mail_template_json(p_kind), btrim(p_reason));
  RETURN public.mail_template_json(p_kind);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_template_json(text)', 'admin_mail_templates()', 'mail_template_for(text)',
    'admin_save_mail_template(text,boolean,text,text,text,integer)',
    'admin_reset_mail_template(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON mail_templates TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_mail_templates(), mail_template_for(text),
      admin_save_mail_template(text, boolean, text, text, text, integer),
      admin_reset_mail_template(text, text, integer) TO sham_app;
    REVOKE INSERT, UPDATE, DELETE, SELECT ON mail_templates FROM sham_app, sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_mail_templates(), mail_template_for(text),
      admin_save_mail_template(text, boolean, text, text, text, integer),
      admin_reset_mail_template(text, text, integer) TO sham_app;
  END IF;
END $$;

-- Data reset: the templates are configuration (KEEP), like notification_transport_settings.
GRANT SELECT, UPDATE ON mail_templates TO sham_reset_owner;
DO $$
DECLARE def text; n text := '''notification_transport_settings'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('mail_templates' IN def) = 0 AND position(n IN def) > 0 THEN
    EXECUTE replace(def, n, n || '''mail_templates'', ');
  END IF;
END $$;
