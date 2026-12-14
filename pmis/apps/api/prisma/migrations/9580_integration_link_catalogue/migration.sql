-- 9580_integration_link_catalogue (contract 0.15.9580, ERP linkage PR-A part 12): the register-links catalogue doors
-- read and write the ERP columns of 9571 (link_type, erp_entity, erp_relation, direction, integrity_mode,
-- resolve_external). Same gate, same ETag, same no-delete rule; the new keys are optional everywhere, so a body
-- written for 0713 is still valid. Mirror: db/sql/9580_integration_link_catalogue.sql (kept byte-identical).
-- Additive, SAFE TO REPEAT.

CREATE OR REPLACE FUNCTION public.register_link_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_register', k.register_key, 'field', k.field_code, 'to_register', k.target_register,
                'target_record_type', k.target_record_type, 'target_state', k.target_state, 'same_site', k.same_site, 'enforce', k.enforce, 'enabled', k.is_active,
                'link_type', k.link_type, 'erp_entity', k.erp_entity, 'erp_relation', k.erp_relation,
                'direction', k.direction, 'integrity_mode', k.integrity_mode, 'resolve_external', k.resolve_external)
                ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k),
    'version', (SELECT coalesce(sum(k.rev), 0)::integer FROM public.register_links k),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_register_link_catalogue_save(p_links jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; e jsonb; o public.register_links%ROWTYPE; i int := 0; k text; seen text[] := ARRAY[]::text[]; nxt integer; changed boolean := false;
  lt text; dm text; im text; re boolean;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_links IS NULL OR jsonb_typeof(p_links) <> 'array' OR jsonb_array_length(p_links) > 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'invalid', 'A list of at most 300 links.')));
  END IF;
  LOCK TABLE public.register_links IN SHARE ROW EXCLUSIVE MODE;
  cur := public.register_link_catalogue();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  -- validate the whole list first, so a refused list changes nothing
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    i := i + 1;
    IF jsonb_typeof(e) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'invalid', 'An object.'))); END IF;
    FOREACH k IN ARRAY ARRAY['from_register', 'field', 'to_register'] LOOP
      IF coalesce(e ->> k, '') !~ '^[a-z][a-z0-9_]{0,63}$' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/' || k, 'invalid', 'A register key or field code.')));
      END IF;
    END LOOP;
    IF (e ->> 'from_register') || '.' || (e ->> 'field') = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'duplicate', 'One link per field.')));
    END IF;
    seen := seen || ((e ->> 'from_register') || '.' || (e ->> 'field'));
    -- the ERP columns, optional, validated when present
    IF e ? 'link_type' AND e ->> 'link_type' IS NOT NULL AND e ->> 'link_type' NOT IN ('one_many', 'many_one', 'parent_child') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/link_type', 'invalid', 'one_many, many_one or parent_child.')));
    END IF;
    IF e ? 'direction' AND coalesce(e ->> 'direction', 'both') NOT IN ('in', 'out', 'both') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/direction', 'invalid', 'in, out or both.')));
    END IF;
    IF e ? 'integrity_mode' AND coalesce(e ->> 'integrity_mode', 'report') NOT IN ('report', 'refuse') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/integrity_mode', 'invalid', 'report or refuse.')));
    END IF;
    FOREACH k IN ARRAY ARRAY['erp_entity', 'erp_relation'] LOOP
      IF e ->> k IS NOT NULL AND char_length(e ->> k) NOT BETWEEN 1 AND 120 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/' || k, 'invalid', '1-120 chars.')));
      END IF;
    END LOOP;
    SELECT * INTO o FROM public.register_links x WHERE x.register_key = e ->> 'from_register' AND x.field_code = e ->> 'field';
    IF FOUND THEN
      IF o.target_register <> e ->> 'to_register' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/to_register', 'builtin', 'A declared link keeps its target; switch it off instead.')));
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'from_register' AND d.kind = 'register')
       OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'to_register' AND d.kind = 'register') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'unknown_register', 'Both registers must exist.')));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = e ->> 'from_register' AND f.code = e ->> 'field' AND f.field_type = 'text') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/field', 'unknown_field', 'A text field of the source register.')));
      END IF;
    END IF;
  END LOOP;
  -- nothing is deleted: a declared link missing from the new list is refused
  IF EXISTS (SELECT 1 FROM public.register_links x WHERE NOT ((x.register_key || '.' || x.field_code) = ANY (seen))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'no_delete', 'A link is switched off, never removed.')));
  END IF;
  SELECT coalesce(max(sort_order), 0) + 10 INTO nxt FROM public.register_links;
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    lt := e ->> 'link_type'; dm := coalesce(e ->> 'direction', 'both'); im := coalesce(e ->> 'integrity_mode', 'report');
    re := coalesce((e ->> 'resolve_external')::boolean, false);
    SELECT * INTO o FROM public.register_links x WHERE x.register_key = e ->> 'from_register' AND x.field_code = e ->> 'field';
    IF FOUND THEN
      lt := coalesce(lt, o.link_type);
      IF NOT (e ? 'direction') THEN dm := o.direction; END IF;
      IF NOT (e ? 'integrity_mode') THEN im := o.integrity_mode; END IF;
      IF NOT (e ? 'resolve_external') THEN re := o.resolve_external; END IF;
      -- 4081 enforce guard, kept in this redefinition: switching Enforce (or same-site) on is refused over breaking records.
      IF coalesce((e ->> 'enforce')::boolean, o.enforce) AND (NOT o.enforce OR (coalesce((e ->> 'same_site')::boolean, o.same_site) AND NOT o.same_site)) THEN
        PERFORM public.register_link_enforce_guard(o.register_key, o.field_code, coalesce((e ->> 'same_site')::boolean, o.same_site), o.target_register);
      END IF;
      UPDATE public.register_links SET is_active = coalesce((e ->> 'enabled')::boolean, o.is_active), enforce = coalesce((e ->> 'enforce')::boolean, o.enforce),
             same_site = coalesce((e ->> 'same_site')::boolean, o.same_site),
             link_type = lt, erp_entity = coalesce(e ->> 'erp_entity', o.erp_entity), erp_relation = coalesce(e ->> 'erp_relation', o.erp_relation),
             direction = dm, integrity_mode = im, resolve_external = re, rev = o.rev + 1
       WHERE register_key = o.register_key AND field_code = o.field_code
         AND (is_active, enforce, same_site, link_type, erp_entity, erp_relation, direction, integrity_mode, resolve_external)
             IS DISTINCT FROM
             (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce), coalesce((e ->> 'same_site')::boolean, o.same_site),
              lt, coalesce(e ->> 'erp_entity', o.erp_entity), coalesce(e ->> 'erp_relation', o.erp_relation), dm, im, re);
      IF FOUND THEN changed := true; END IF;
    ELSE
      IF coalesce((e ->> 'enforce')::boolean, false) THEN PERFORM public.register_link_enforce_guard(e ->> 'from_register', e ->> 'field', coalesce((e ->> 'same_site')::boolean, false), e ->> 'to_register'); END IF;
      INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, sort_order,
              link_type, erp_entity, erp_relation, direction, integrity_mode, resolve_external)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), nxt, lt, e ->> 'erp_entity', e ->> 'erp_relation', dm, im, re);
      nxt := nxt + 10; changed := true;
    END IF;
  END LOOP;
  IF NOT changed THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The links are already these.')); END IF;
  PERFORM public.log_audit_write('register_links_update', 'setting', 'register_links', jsonb_build_object('links', cur -> 'links'),
    jsonb_build_object('links', public.register_link_catalogue() -> 'links'), btrim(p_reason));
  RETURN public.register_link_catalogue();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- One integration engine: the connector registry. Every external connector (ERP, Jira, Slack,
-- Teams, calendar, schedule, SCIM, SSO, e-sign, release) registers HERE once — kind, labels,
-- category, capabilities, its settings key and the engine that owns its data — instead of keeping
-- a parallel registry or message/calendar store in its own carrier. A link may name its
-- connector_kind; PMO wiring reads this registry, it never stores a copy. All connectors start
-- disabled; enabling stays in each connector's own settings door.
CREATE TABLE IF NOT EXISTS integration_connectors (
  kind text PRIMARY KEY CHECK (kind ~ '^[a-z][a-z0-9_-]{1,39}$'),
  label_en text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 1 AND 80),
  label_ar text NOT NULL CHECK (char_length(btrim(label_ar)) BETWEEN 1 AND 80),
  category text NOT NULL CHECK (category IN ('erp','tracker','messaging','calendar','schedule','identity','signing','release','generic')),
  capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
  settings_key text,
  owner_engine text NOT NULL DEFAULT 'integration',
  enabled boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  row_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE integration_connectors ENABLE ROW LEVEL SECURITY; -- no policy: definer doors only
GRANT SELECT, INSERT, UPDATE ON integration_connectors TO pmis_definer;
GRANT SELECT, UPDATE ON integration_connectors TO pmis_reset_owner;
REVOKE ALL ON integration_connectors FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_connectors FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_connectors FROM sham_app'; END IF;
END $$;
INSERT INTO integration_connectors (kind, label_en, label_ar, category, capabilities, settings_key, owner_engine, sort_order) VALUES
  ('erp','ERP','نظام تخطيط الموارد','erp','["sync","outbox","ingest","recon"]','integrations.global','integration',10),
  ('jira','Jira','Jira','tracker','["sync","inbound","outbound"]','integrations.jira','integration',20),
  ('slack','Slack','Slack','messaging','["notify","inbound"]','integrations.slack','notifications',30),
  ('teams','Microsoft Teams','Microsoft Teams','messaging','["notify","inbound"]','integrations.teams','notifications',40),
  ('calendar','Calendar','التقويم','calendar','["sync","inbound","outbound"]','integrations.calendar','calendar',50),
  ('schedule','Project schedule','جدول المشروع','schedule','["sync","import","export"]','integrations.schedule','integration',60),
  ('scim','SCIM provisioning','SCIM','identity','["provisioning","test"]','integrations.scim','identity',70),
  ('sso','Single sign-on','تسجيل الدخول الموحد','identity','["oidc","saml"]','integrations.sso','identity',80),
  ('esign','E-signature','التوقيع الإلكتروني','signing','["envelope","webhook"]','integrations.esign','documents',90),
  ('release','Release','الإصدارات','release','["sync"]','integrations.release','integration',100)
ON CONFLICT (kind) DO NOTHING;
ALTER TABLE integration_links ADD COLUMN IF NOT EXISTS connector_kind text REFERENCES integration_connectors (kind) ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION public.integration_connectors_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('connectors', coalesce((
    SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'label_en', c.label_en, 'label_ar', c.label_ar,
      'category', c.category, 'capabilities', c.capabilities, 'settings_key', c.settings_key,
      'owner_engine', c.owner_engine, 'enabled', c.enabled, 'sort_order', c.sort_order,
      'row_version', c.row_version,
      'links', (SELECT count(*) FROM public.integration_links l WHERE l.connector_kind = c.kind AND l.archived_at IS NULL))
      ORDER BY c.sort_order, c.kind)
    FROM public.integration_connectors c), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_register_integration_connector(p_kind text, p_label_en text, p_label_ar text, p_category text, p_capabilities jsonb, p_settings_key text, p_owner_engine text, p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; row public.integration_connectors%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind IS NULL OR p_kind !~ '^[a-z][a-z0-9_-]{1,39}$' THEN PERFORM public.wfe_err1('/kind', 'invalid', 'A connector kind like jira.'); END IF;
  IF p_category NOT IN ('erp','tracker','messaging','calendar','schedule','identity','signing','release','generic') THEN
    PERFORM public.wfe_err1('/category', 'invalid', 'Unknown connector category.'); END IF;
  IF p_capabilities IS NULL OR jsonb_typeof(p_capabilities) <> 'array' THEN
    PERFORM public.wfe_err1('/capabilities', 'invalid', 'Capabilities is a list.'); END IF;
  SELECT * INTO row FROM public.integration_connectors WHERE kind = p_kind FOR UPDATE;
  IF FOUND THEN
    IF p_version IS NOT NULL AND p_version <> row.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := to_jsonb(row);
    UPDATE public.integration_connectors SET label_en = p_label_en, label_ar = p_label_ar, category = p_category,
      capabilities = p_capabilities, settings_key = p_settings_key, owner_engine = coalesce(nullif(btrim(p_owner_engine), ''), 'integration'),
      enabled = coalesce(p_enabled, false), row_version = row_version + 1, updated_at = clock_timestamp()
     WHERE kind = p_kind RETURNING * INTO row;
  ELSE
    INSERT INTO public.integration_connectors (kind, label_en, label_ar, category, capabilities, settings_key, owner_engine, enabled, sort_order)
    VALUES (p_kind, p_label_en, p_label_ar, p_category, p_capabilities, p_settings_key,
            coalesce(nullif(btrim(p_owner_engine), ''), 'integration'), coalesce(p_enabled, false), 500)
    RETURNING * INTO row;
    before := NULL;
  END IF;
  PERFORM public.log_audit_write('integration_connector_registered', 'integration_connector', p_kind, before, to_jsonb(row), btrim(p_reason));
  RETURN public.integration_connectors_json();
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_connectors_json()', 'admin_register_integration_connector(text,text,text,text,jsonb,text,text,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.integration_connectors_json(),
      public.admin_register_integration_connector(text,text,text,text,jsonb,text,text,boolean,text,integer) TO pmis_app;
  END IF;
END $$;

-- Data reset (0152): the connector catalogue is configuration, KEEP, next to integration_links.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_connectors''' IN def) = 0 THEN
    IF position('''integration_links'', ''integration_identities''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: integration_links anchor was not found'; END IF;
    def := replace(def, '''integration_links'', ''integration_identities''', '''integration_links'', ''integration_identities'', ''integration_connectors''');
    EXECUTE def;
  END IF;
END $$;
