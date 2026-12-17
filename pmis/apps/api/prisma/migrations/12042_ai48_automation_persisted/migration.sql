-- 12042_ai48_automation_persisted: persisted completion for AI-05.01 AI-05.02 AI-05.05 AI-05.09 AI-05.11 SYS-09 INT-05 SURF-01 SURF-02.
-- ai48 persisted core: hierarchical stored settings, scoped records, event log,
-- notification outbox with DLQ, background trigger tick. Idempotent: the same
-- core is carried by each ai-design48 carrier under its own migration number;
-- merging a second carrier re-runs CREATE IF NOT EXISTS / OR REPLACE only.
-- Scope is always server-derived: app_actor(), role assignments, wf_actor_regions.
-- Nothing in a request body can widen scope or permissions: every door checks
-- app_has_permission / app_actor_is_admin against the real permission grid.

CREATE TABLE IF NOT EXISTS public.ai48_settings (
  scope text NOT NULL CHECK (scope IN ('global','tenant','project','role','user')),
  scope_id text NOT NULL DEFAULT '',
  key text NOT NULL,
  value jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  reason text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, scope_id, key)
);
CREATE TABLE IF NOT EXISTS public.ai48_settings_history (
  id bigserial PRIMARY KEY,
  scope text NOT NULL, scope_id text NOT NULL DEFAULT '', key text NOT NULL,
  value jsonb NOT NULL, version integer NOT NULL, reason text,
  changed_by uuid, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.ai48_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_code text NOT NULL,
  kind text NOT NULL,
  owner_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  project_code text,
  region_id integer,
  status text NOT NULL DEFAULT 'open',
  title text NOT NULL DEFAULT '',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1,
  idempotency_key text,
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ai48_records_idem_idx ON public.ai48_records (owner_id, item_code, kind, idempotency_key) WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ai48_records_owner_idx ON public.ai48_records (owner_id, item_code, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS ai48_records_due_idx ON public.ai48_records (due_at) WHERE deleted_at IS NULL AND status IN ('open','pending','quarantined','active','awaiting-approval');
CREATE TABLE IF NOT EXISTS public.ai48_events (
  id bigserial PRIMARY KEY,
  record_id uuid REFERENCES public.ai48_records(id) ON DELETE CASCADE,
  item_code text NOT NULL, event text NOT NULL,
  actor_id uuid, payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.ai48_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid REFERENCES public.ai48_records(id) ON DELETE CASCADE,
  item_code text NOT NULL, kind text NOT NULL DEFAULT 'ai48_notice',
  recipient_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text NOT NULL, body text, link text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','dead')),
  attempts integer NOT NULL DEFAULT 0, last_error text,
  created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS ai48_outbox_pending_idx ON public.ai48_outbox (created_at) WHERE status = 'pending';

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ai48_settings','ai48_settings_history','ai48_records','ai48_events','ai48_outbox'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer_read', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t || '_definer_read', t);
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO pmis_definer USING (true)', t || '_definer_read', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- data reset classification (0152), tolerant idempotent patch
DO $$ DECLARE def text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('''ai48_settings''' IN def) = 0 AND position('''link_triggers''' IN def) > 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''ai48_settings'', ''ai48_settings_history''');
  END IF;
  IF position('''ai48_records''' IN def) = 0 AND position('''alert_rule_fires''' IN def) > 0 THEN
    def := replace(def, '''alert_rule_fires''', '''alert_rule_fires'', ''ai48_records'', ''ai48_events'', ''ai48_outbox''');
  END IF;
  EXECUTE def;
END $$;

CREATE OR REPLACE FUNCTION public.ai48_item_module(p_item text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE
  WHEN p_item IN ('AI-04.04','AI-08.02','MOB-04','MOB-18') THEN 'quality'
  WHEN p_item IN ('AI-06.02','AI-06.03','AI-06.06','QAL-28') THEN 'library'
  WHEN p_item IN ('AI-08.03','AI-08.04') THEN 'rf_design'
  WHEN p_item = 'AI-08.05' THEN 'sites'
  WHEN p_item IN ('AI-09.03','AI-09.05') THEN 'risks'
  WHEN p_item = 'AI-10.02' THEN 'procurement'
  WHEN p_item IN ('AI-03.17','QAL-08') THEN 'reports'
  WHEN p_item = 'QAL-25' THEN 'audit'
  WHEN p_item = 'AI-07.01' THEN 'meetings'
  WHEN p_item IN ('AI-07.04','AI-07.05') THEN 'mail.self'
  WHEN p_item IN ('MOB-13','MOB-11') THEN 'messages'
  WHEN p_item IN ('SEC-06','MOB-16','SURF-09') THEN 'admin.settings'
  ELSE 'ai' END $$;

CREATE OR REPLACE FUNCTION public.ai48_require(p_item text, p_action text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); module_ text := public.ai48_item_module(p_item);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'ai48: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF module_ = 'admin.settings' THEN
    IF NOT public.app_actor_is_admin('admin.settings', p_action::"PermissionAction") THEN
      RAISE EXCEPTION 'ai48: % on admin.settings required', p_action USING ERRCODE = 'insufficient_privilege'; END IF;
  ELSIF NOT (public.app_has_permission(actor, module_, p_action::"PermissionAction")
             OR public.app_has_permission(actor, 'ai', p_action::"PermissionAction")) THEN
    RAISE EXCEPTION 'ai48: % on % (or ai) required', p_action, module_ USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.ai48_scope() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'ai48: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'user_id', actor,
    'roles', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.user_role_assignments a
      JOIN public.roles r ON r.id = a.role_id
      WHERE a.user_id = actor AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())), '[]'::jsonb),
    'regions', public.wf_actor_regions('ai', 'view'::"PermissionAction"),
    'is_admin', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION public.ai48_settings_resolve(p_key text, p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); layers jsonb := '[]'::jsonb; r record; roles text[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'ai48: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_has_permission(actor, 'ai', 'view'::"PermissionAction")
          OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")) THEN
    RAISE EXCEPTION 'ai48: view on ai required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(array_agg(DISTINCT ro.code), '{}') INTO roles FROM public.user_role_assignments a
    JOIN public.roles ro ON ro.id = a.role_id
    WHERE a.user_id = actor AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now());
  FOR r IN SELECT * FROM public.ai48_settings s WHERE s.key = p_key AND (
      s.scope IN ('global','tenant')
      OR (s.scope = 'project' AND p_project IS NOT NULL AND s.scope_id = p_project)
      OR (s.scope = 'role' AND s.scope_id = ANY (roles))
      OR (s.scope = 'user' AND s.scope_id = actor::text))
    ORDER BY CASE s.scope WHEN 'global' THEN 1 WHEN 'tenant' THEN 2 WHEN 'project' THEN 3 WHEN 'role' THEN 4 ELSE 5 END
  LOOP layers := layers || jsonb_build_object('scope', r.scope, 'scope_id', r.scope_id, 'value', r.value, 'version', r.version, 'updated_at', r.updated_at); END LOOP;
  RETURN jsonb_build_object('key', p_key, 'project', p_project, 'layers', layers,
    'found', jsonb_array_length(layers) > 0,
    'value', CASE WHEN jsonb_array_length(layers) > 0 THEN layers -> -1 -> 'value' ELSE NULL END,
    'scope', CASE WHEN jsonb_array_length(layers) > 0 THEN layers -> -1 ->> 'scope' ELSE NULL END);
END $$;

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

CREATE OR REPLACE FUNCTION public.ai48_record_json(r public.ai48_records) RETURNS jsonb
LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('id', r.id, 'item_code', r.item_code, 'kind', r.kind,
  'owner_id', r.owner_id, 'project_code', r.project_code, 'region_id', r.region_id, 'status', r.status,
  'title', r.title, 'payload', r.payload, 'links', r.links, 'version', r.version, 'due_at', r.due_at,
  'created_at', r.created_at, 'updated_at', r.updated_at) $$;

CREATE OR REPLACE FUNCTION public.ai48_record_save(p_item text, p_kind text, p_id uuid, p_title text,
  p_payload jsonb, p_links jsonb, p_project text, p_region int, p_status text, p_idem text, p_due timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid; r public.ai48_records; regions int[];
BEGIN
  actor := public.ai48_require(p_item, 'edit');
  IF p_links IS NOT NULL AND jsonb_typeof(p_links) <> 'array' THEN RAISE EXCEPTION 'ai48: links must be an array' USING ERRCODE = 'raise_exception'; END IF;
  regions := public.wf_actor_regions(public.ai48_item_module(p_item), 'edit'::"PermissionAction");
  IF p_region IS NOT NULL AND regions IS NOT NULL AND NOT (p_region = ANY (regions)) THEN
    RAISE EXCEPTION 'ai48: region outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ai48_records (item_code, kind, owner_id, project_code, region_id, status, title, payload, links, idempotency_key, due_at)
    VALUES (p_item, p_kind, actor, nullif(btrim(coalesce(p_project,'')),''), p_region,
            coalesce(nullif(p_status,''),'open'), coalesce(p_title,''), coalesce(p_payload,'{}'::jsonb),
            coalesce(p_links,'[]'::jsonb), nullif(p_idem,''), p_due)
    ON CONFLICT (owner_id, item_code, kind, idempotency_key) WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL
    DO UPDATE SET updated_at = public.ai48_records.updated_at
    RETURNING * INTO r;
  ELSE
    SELECT * INTO r FROM public.ai48_records WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
    IF r IS NULL THEN RAISE EXCEPTION 'ai48: record not found' USING ERRCODE = 'raise_exception'; END IF;
    IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
      RAISE EXCEPTION 'ai48: only the owner or an admin may change this record' USING ERRCODE = 'insufficient_privilege'; END IF;
    UPDATE public.ai48_records SET title = coalesce(p_title, title), payload = coalesce(p_payload, payload),
      links = coalesce(p_links, links), project_code = coalesce(nullif(btrim(coalesce(p_project,'')),''), project_code),
      region_id = coalesce(p_region, region_id), status = coalesce(nullif(p_status,''), status),
      due_at = coalesce(p_due, due_at), version = version + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO r;
  END IF;
  INSERT INTO public.ai48_events (record_id, item_code, event, actor_id, payload)
  VALUES (r.id, r.item_code, CASE WHEN p_id IS NULL THEN 'created' ELSE 'updated' END, actor,
          jsonb_build_object('kind', r.kind, 'status', r.status, 'version', r.version));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('ai48_record_save', 'ai48_record', r.id::text, actor, public.ai48_record_json(r), 'ai', 'api');
  RETURN public.ai48_record_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_record_list(p_item text, p_kind text, p_status text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid; regions int[]; see_all boolean;
BEGIN
  actor := public.ai48_require(p_item, 'view');
  regions := public.wf_actor_regions(public.ai48_item_module(p_item), 'view'::"PermissionAction");
  see_all := public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
             OR public.app_has_permission(actor, 'ai', 'view_audit'::"PermissionAction");
  RETURN coalesce((SELECT jsonb_agg(public.ai48_record_json(x) ORDER BY x.updated_at DESC) FROM (
    SELECT * FROM public.ai48_records r WHERE r.deleted_at IS NULL AND r.item_code = p_item
      AND (p_kind IS NULL OR r.kind = p_kind) AND (p_status IS NULL OR r.status = p_status)
      AND (see_all OR r.owner_id = actor)
      AND (regions IS NULL OR r.region_id IS NULL OR r.region_id = ANY (regions))
    ORDER BY r.updated_at DESC LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_record_transition(p_id uuid, p_to text, p_reason text, p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.ai48_records; actor uuid;
BEGIN
  SELECT * INTO r FROM public.ai48_records WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF r IS NULL THEN RAISE EXCEPTION 'ai48: record not found' USING ERRCODE = 'raise_exception'; END IF;
  actor := public.ai48_require(r.item_code,
    CASE WHEN p_to IN ('approved','released','rejected','corrected','done','closed') THEN 'approve' ELSE 'edit' END);
  IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
     AND NOT public.app_has_permission(actor, 'ai', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'ai48: not your record' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_to NOT IN ('open','pending','quarantined','active','awaiting-approval','approved','released','rejected','corrected','done','closed','stopped','dead','synced','conflict-review') THEN
    RAISE EXCEPTION 'ai48: bad status' USING ERRCODE = 'raise_exception'; END IF;
  UPDATE public.ai48_records SET status = p_to, payload = payload || coalesce(p_patch, '{}'::jsonb),
    version = version + 1, updated_at = now() WHERE id = p_id RETURNING * INTO r;
  INSERT INTO public.ai48_events (record_id, item_code, event, actor_id, payload)
  VALUES (r.id, r.item_code, 'transition:' || p_to, actor, jsonb_build_object('reason', p_reason, 'patch', coalesce(p_patch,'{}'::jsonb)));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('ai48_record_transition', 'ai48_record', r.id::text, actor, public.ai48_record_json(r), p_reason, 'ai', 'api');
  IF r.owner_id <> actor THEN
    INSERT INTO public.ai48_outbox (record_id, item_code, recipient_id, title, body, link)
    VALUES (r.id, r.item_code, r.owner_id, 'AI item ' || r.item_code || ' is now ' || p_to, p_reason, '/ai/design48');
  END IF;
  RETURN public.ai48_record_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_notify(p_record uuid, p_recipient uuid, p_title text, p_body text, p_link text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.ai48_records; o public.ai48_outbox;
BEGIN
  SELECT * INTO r FROM public.ai48_records WHERE id = p_record AND deleted_at IS NULL;
  IF r IS NULL THEN RAISE EXCEPTION 'ai48: record not found' USING ERRCODE = 'raise_exception'; END IF;
  PERFORM public.ai48_require(r.item_code, 'edit');
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_recipient) THEN
    RAISE EXCEPTION 'ai48: recipient not found' USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.ai48_outbox (record_id, item_code, recipient_id, title, body, link)
  VALUES (r.id, r.item_code, p_recipient, p_title, p_body, p_link) RETURNING * INTO o;
  RETURN jsonb_build_object('id', o.id, 'status', o.status, 'recipient_id', o.recipient_id);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_outbox_dispatch(p_limit int DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE o record; sent int := 0; dead int := 0;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'ai48: actor or signed job required' USING ERRCODE = 'insufficient_privilege'; END IF;
  FOR o IN SELECT * FROM public.ai48_outbox WHERE status = 'pending' ORDER BY created_at
           LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      VALUES (o.recipient_id, 'in_app', o.kind, o.title, o.body, o.link, 'ai');
      UPDATE public.ai48_outbox SET status = 'sent', sent_at = now(), attempts = attempts + 1 WHERE id = o.id;
      sent := sent + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.ai48_outbox SET attempts = attempts + 1, last_error = SQLERRM,
        status = CASE WHEN attempts + 1 >= 5 THEN 'dead' ELSE 'pending' END WHERE id = o.id;
      IF o.attempts + 1 >= 5 THEN dead := dead + 1; END IF;
    END;
  END LOOP;
  RETURN jsonb_build_object('sent', sent, 'dead', dead);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_trigger_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; escalated int := 0; dispatched jsonb;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'ai48: actor or signed job required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('sham.ai48_triggers')) THEN
    RETURN jsonb_build_object('escalated', 0, 'locked', true); END IF;
  FOR r IN SELECT * FROM public.ai48_records
           WHERE deleted_at IS NULL AND due_at IS NOT NULL AND due_at < now()
             AND status IN ('open','pending','quarantined','active','awaiting-approval')
             AND NOT EXISTS (SELECT 1 FROM public.ai48_events e WHERE e.record_id = ai48_records.id
                             AND e.event = 'escalated' AND e.created_at > now() - interval '12 hours')
           ORDER BY due_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    INSERT INTO public.ai48_events (record_id, item_code, event, payload)
    VALUES (r.id, r.item_code, 'escalated', jsonb_build_object('due_at', r.due_at, 'status', r.status));
    INSERT INTO public.ai48_outbox (record_id, item_code, recipient_id, title, body, link)
    VALUES (r.id, r.item_code, r.owner_id, 'Overdue AI item ' || r.item_code, r.title, '/ai/design48');
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, module_key, via, job_name)
    VALUES ('ai48_escalated', 'ai48_record', r.id::text, public.ai48_record_json(r), 'due date passed', 'ai', 'job', 'ai48_triggers');
    escalated := escalated + 1;
  END LOOP;
  dispatched := public.ai48_outbox_dispatch(100);
  RETURN jsonb_build_object('escalated', escalated, 'outbox', dispatched);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.ai48_item_module(text)','public.ai48_require(text,text)','public.ai48_scope()',
    'public.ai48_settings_resolve(text,text)','public.ai48_settings_save(text,text,text,jsonb,text)',
    'public.ai48_settings_rollback(text,text,text,integer,text)',
    'public.ai48_record_save(text,text,uuid,text,jsonb,jsonb,text,integer,text,text,timestamptz)',
    'public.ai48_record_list(text,text,text,integer)','public.ai48_record_transition(uuid,text,text,jsonb)',
    'public.ai48_notify(uuid,uuid,text,text,text)','public.ai48_outbox_dispatch(integer)','public.ai48_trigger_tick()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.ai48_record_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.ai48_records; actor uuid; regions int[];
BEGIN
  SELECT * INTO r FROM public.ai48_records WHERE id = p_id AND deleted_at IS NULL;
  IF r IS NULL THEN RAISE EXCEPTION 'ai48: record not found' USING ERRCODE = 'raise_exception'; END IF;
  actor := public.ai48_require(r.item_code, 'view');
  regions := public.wf_actor_regions(public.ai48_item_module(r.item_code), 'view'::"PermissionAction");
  IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
     AND NOT public.app_has_permission(actor, 'ai', 'view_audit'::"PermissionAction") THEN
    RAISE EXCEPTION 'ai48: not your record' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF regions IS NOT NULL AND r.region_id IS NOT NULL AND NOT (r.region_id = ANY (regions)) THEN
    RAISE EXCEPTION 'ai48: region outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.ai48_record_json(r);
END $$;
DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.ai48_record_get(uuid) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.ai48_record_get(uuid) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.ai48_record_get(uuid) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.ai48_record_get(uuid) TO pmis_app';
  END IF;
END $$;

-- Seed the global layer for this surface (stored, editable, audited thereafter).
INSERT INTO public.ai48_settings (scope, scope_id, key, value, version, reason)
VALUES ('global', '', 'ai48.automation', '{"enabled": true}'::jsonb, 1, 'ai48 automation global seed')
ON CONFLICT (scope, scope_id, key) DO NOTHING;
INSERT INTO public.ai48_settings_history (scope, scope_id, key, value, version, reason)
SELECT scope, scope_id, key, value, version, reason FROM public.ai48_settings
WHERE scope='global' AND scope_id='' AND key='ai48.automation'
  AND NOT EXISTS (SELECT 1 FROM public.ai48_settings_history h WHERE h.key='ai48.automation' AND h.version=1);

-- Automation guardrails slice (AI-05.03/04/06/07/08/10, PLATREV-28,
-- APPROVED-05/06): lookup indexes for guarded runs, approval gates,
-- activation decisions, observability traces and the unified job registry.
-- Idempotent; no new table, no new permission key, RLS unchanged.
CREATE INDEX IF NOT EXISTS ai48_records_guard_idx
  ON public.ai48_records (item_code, kind, status, created_at DESC)
  WHERE deleted_at IS NULL;
COMMENT ON INDEX public.ai48_records_guard_idx IS
  'Automation guardrails: idempotency/rate/DLQ, approval gate, loop decision, trace, job_registry lookups';
