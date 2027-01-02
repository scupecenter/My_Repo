-- 202701021319_scim_complete (package 14: SCIM completeness, carrier #3895).
-- Mirror: db/sql/202701021319_scim_complete.sql (kept identical).
-- Renumbered from 12741 on 2026-12-27: lexicographic order replayed 12741
-- before 1290/4296/8109/9632, so the fresh-database gate failed on tables
-- that do not exist yet and the number was unreserved. 999696 sorts after
-- 4296/8109/9178/9632/9634 and 999695, before the 9997 RLS policy sweep and
-- the 9998 definer patch, so every dependency exists and the sweeps stay
-- final. Verified free in this tree and in migration-reservations.md.
-- The identity json now carries the stored attribute set (name, phoneNumbers,
-- title, enterprise fields, ...); scim_delete is the actual delete door: the
-- identity link row is removed and the local account disabled in one audited
-- transaction. Additive, OFF by default (scim kind unchanged). SAFE TO REPEAT.

CREATE OR REPLACE FUNCTION public.scim_identity_json(p public.scim_identities) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'external_id', p.external_id, 'user_id', p.user_id,
    'user_name', p.user_name, 'email', p.email, 'display_name', p.display_name, 'active', p.active,
    'attrs', COALESCE(p.attrs, '{}'::jsonb),
    'status', (SELECT u.status::text FROM public.users u WHERE u.id = p.user_id),
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.scim_delete(p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ident public.scim_identities%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  SELECT * INTO ident FROM public.scim_identities
   WHERE external_id = p_id OR id::text = p_id LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.users SET status = 'disabled'::"UserStatus", updated_at = now() WHERE id = ident.user_id;
  DELETE FROM public.group_members WHERE user_id = ident.user_id;
  DELETE FROM public.scim_identities WHERE id = ident.id;
  PERFORM public.ext_audit('scim_identity_delete', 'scim_identity', ident.id::text,
    jsonb_build_object('external_id', ident.external_id, 'email', ident.email), NULL,
    'SCIM actual delete: identity link removed, account disabled.');
  RETURN jsonb_build_object('deleted', true, 'id', ident.id, 'external_id', ident.external_id);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['scim_identity_json(scim_identities)', 'scim_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.scim_identities TO pmis_identity_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.scim_delete(text) TO sham_app;
    REVOKE ALL ON FUNCTION public.scim_identity_json(scim_identities) FROM sham_app;
  END IF;
END $$;

-- Group resource json now carries active + link timestamps (etag source), and
-- scim_group_delete is the actual group delete door: link + memberships removed,
-- local group deactivated, one audited transaction (not a deactivate alias).
CREATE OR REPLACE FUNCTION public.scim_group_json(p_group_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', g.id, 'external_id', l.external_id, 'display_name', g.name, 'active', g.is_active,
    'created_at', l.created_at, 'updated_at', l.updated_at,
    'members', COALESCE((SELECT jsonb_agg(COALESCE(i.id::text, gm.user_id::text))
                           FROM public.group_members gm
                           LEFT JOIN public.scim_identities i ON i.user_id = gm.user_id
                          WHERE gm.group_id = g.id), '[]'::jsonb))
  FROM public.groups g LEFT JOIN public.sso_scim_group_links l ON l.group_id = g.id WHERE g.id = p_group_id
$$;

CREATE OR REPLACE FUNCTION public.scim_groups_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', g.id, 'external_id', l.external_id, 'display_name', g.name,
      'active', g.is_active, 'created_at', l.created_at, 'updated_at', l.updated_at,
      'members', COALESCE((SELECT jsonb_agg(COALESCE(i.id::text, gm.user_id::text))
                              FROM public.group_members gm
                              LEFT JOIN public.scim_identities i ON i.user_id = gm.user_id
                             WHERE gm.group_id = g.id),
                           '[]'::jsonb)) ORDER BY g.name)
    FROM public.groups g LEFT JOIN public.sso_scim_group_links l ON l.group_id = g.id WHERE g.is_active), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.scim_group_delete(p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.sso_scim_group_links%ROWTYPE; v_members integer := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  SELECT * INTO l FROM public.sso_scim_group_links
   WHERE external_id = p_id OR (p_id ~ '^[0-9a-fA-F-]{36}$' AND group_id = p_id::uuid) LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.group_members WHERE group_id = l.group_id;
  GET DIAGNOSTICS v_members = ROW_COUNT;
  UPDATE public.groups SET is_active = false WHERE id = l.group_id;
  DELETE FROM public.sso_scim_group_links WHERE external_id = l.external_id;
  PERFORM public.sso_audit('scim_group_delete', 'scim_group', l.group_id::text,
    jsonb_build_object('external_id', l.external_id, 'members_removed', v_members), NULL,
    'SCIM actual delete: group link and memberships removed, group deactivated.');
  RETURN jsonb_build_object('deleted', true, 'id', l.group_id, 'external_id', l.external_id,
    'members_removed', v_members);
END $$;

DO $$
DECLARE f text;
BEGIN
  EXECUTE 'ALTER FUNCTION public.scim_group_json(uuid) OWNER TO sham_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.scim_group_json(uuid) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.scim_group_json(uuid) TO sham_definer';
  GRANT EXECUTE ON FUNCTION public.scim_group_json(uuid) TO pmis_identity_owner;
  FOREACH f IN ARRAY ARRAY['scim_groups_json()', 'scim_group_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', f);
  END LOOP;
  GRANT SELECT, UPDATE ON public.groups TO pmis_identity_owner;
  GRANT SELECT, DELETE ON public.group_members TO pmis_identity_owner;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.sso_scim_group_links TO pmis_identity_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.scim_groups_json(), public.scim_group_delete(text) TO sham_app;
    REVOKE ALL ON FUNCTION public.scim_group_json(uuid) FROM sham_app;
  END IF;
END $$;

-- Full delete of the SCIM connection (package 14): one audited door removes the
-- setting row (config + sealed secret), every identity link and group link, and
-- disables the provisioned accounts. Audit/history rows stay; nothing resurrects
-- until an admin re-enters the data and re-activates from Settings.
CREATE OR REPLACE FUNCTION public.scim_setting_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_identities integer := 0; v_groups integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.users u SET status = 'disabled'::"UserStatus", updated_at = now()
   WHERE u.id IN (SELECT i.user_id FROM public.scim_identities i);
  DELETE FROM public.group_members
   WHERE user_id IN (SELECT i.user_id FROM public.scim_identities i);
  DELETE FROM public.scim_identities;
  GET DIAGNOSTICS v_identities = ROW_COUNT;
  IF to_regclass('public.sso_scim_group_links') IS NOT NULL THEN
    DELETE FROM public.group_members
     WHERE group_id IN (SELECT l.group_id FROM public.sso_scim_group_links l);
    UPDATE public.groups g SET is_active = false
     WHERE g.id IN (SELECT l.group_id FROM public.sso_scim_group_links l);
    DELETE FROM public.sso_scim_group_links;
    GET DIAGNOSTICS v_groups = ROW_COUNT;
  END IF;
  DELETE FROM public.ext_integration_settings WHERE kind = 'scim';
  PERFORM public.ext_audit('scim_setting_delete', 'ext_integration_setting', 'scim', NULL,
    jsonb_build_object('identities_removed', v_identities, 'group_links_removed', v_groups),
    btrim(p_reason));
  RETURN jsonb_build_object('kind', 'scim', 'deleted', true,
    'identities_removed', v_identities, 'group_links_removed', v_groups);
END $$;

DO $$
DECLARE t text;
BEGIN
  -- FORCE RLS re-asserted (9178): definer doors only, no app-role table access.
  FOREACH t IN ARRAY ARRAY['ext_integration_settings', 'scim_identities', 'sso_scim_group_links'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  EXECUTE 'ALTER FUNCTION public.scim_setting_delete(text) OWNER TO pmis_identity_owner';
  EXECUTE 'REVOKE ALL ON FUNCTION public.scim_setting_delete(text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.scim_setting_delete(text) TO pmis_identity_owner';
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.ext_integration_settings TO pmis_identity_owner;
  GRANT SELECT, UPDATE ON public.groups TO pmis_identity_owner;
  GRANT SELECT, DELETE ON public.group_members TO pmis_identity_owner;
  GRANT EXECUTE ON FUNCTION public.calc_require_admin(text, boolean),
    public.calc_require_reason(text) TO pmis_identity_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.scim_setting_delete(text) TO sham_app;
  END IF;
END $$;

-- SCIM completeness round 2 (package 14): test-before-enable support, the one
-- automation_event_outbox for every applied SCIM change (retry/DLQ/log ride
-- the automation drain; no parallel queue), tab-3 catalog seed OFF, and the
-- full delete also clears pending/dead SCIM outbox rows. SAFE TO REPEAT.
ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.scim_test_counts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object(
    'users', (SELECT count(*) FROM public.scim_identities),
    'groups', CASE WHEN to_regclass('public.sso_scim_group_links') IS NULL THEN 0
      ELSE (SELECT count(*) FROM public.sso_scim_group_links) END);
END $$;

CREATE OR REPLACE FUNCTION public.scim_event_emit(p_op text, p_external_id text, p_version text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  IF p_op NOT IN ('user_upsert','user_patch','user_delete','user_deactivate',
                  'group_upsert','group_patch','group_delete') THEN
    RAISE EXCEPTION 'unknown SCIM operation' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.automation_event_outbox
    (source, event_name, subject_key, subject, dedupe_key)
  VALUES ('connector', 'scim_' || p_op, 'connector:scim',
    jsonb_build_object('connector', 'scim', 'op', p_op,
      'external_id', left(COALESCE(p_external_id, ''), 512),
      'version', left(COALESCE(p_version, ''), 200)),
    'scim:' || md5(p_op || ':' || COALESCE(p_external_id, '') || ':' || COALESCE(p_version, '')))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('queued', v_id IS NOT NULL, 'outbox_id', v_id,
    'table', 'automation_event_outbox');
END $$;

CREATE OR REPLACE FUNCTION public.scim_delivery_log_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object(
    'table', 'automation_event_outbox',
    'pending', (SELECT count(*) FROM public.automation_event_outbox
      WHERE subject_key = 'connector:scim' AND status = 'pending'),
    'dead_letter', (SELECT count(*) FROM public.automation_event_outbox
      WHERE subject_key = 'connector:scim' AND status = 'dead'),
    'done', (SELECT count(*) FROM public.automation_event_outbox
      WHERE subject_key = 'connector:scim' AND status = 'done'),
    'items', COALESCE((SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC) FROM (
      SELECT jsonb_build_object('id', o.id, 'event_name', o.event_name,
        'status', o.status, 'attempts', o.attempts, 'last_error', o.last_error,
        'subject', o.subject, 'created_at', o.created_at, 'processed_at', o.processed_at) AS x
      FROM public.automation_event_outbox o
      WHERE o.subject_key = 'connector:scim'
      ORDER BY o.created_at DESC LIMIT 200) s), '[]'::jsonb));
END $$;

-- Full delete, extended: pending/dead SCIM outbox rows go with the connection.
CREATE OR REPLACE FUNCTION public.scim_setting_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_identities integer := 0; v_groups integer := 0; v_outbox integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.users u SET status = 'disabled'::"UserStatus", updated_at = now()
   WHERE u.id IN (SELECT i.user_id FROM public.scim_identities i);
  DELETE FROM public.group_members
   WHERE user_id IN (SELECT i.user_id FROM public.scim_identities i);
  DELETE FROM public.scim_identities;
  GET DIAGNOSTICS v_identities = ROW_COUNT;
  IF to_regclass('public.sso_scim_group_links') IS NOT NULL THEN
    DELETE FROM public.group_members
     WHERE group_id IN (SELECT l.group_id FROM public.sso_scim_group_links l);
    UPDATE public.groups g SET is_active = false
     WHERE g.id IN (SELECT l.group_id FROM public.sso_scim_group_links l);
    DELETE FROM public.sso_scim_group_links;
    GET DIAGNOSTICS v_groups = ROW_COUNT;
  END IF;
  DELETE FROM public.automation_event_outbox
   WHERE subject_key = 'connector:scim' AND status IN ('pending', 'dead');
  GET DIAGNOSTICS v_outbox = ROW_COUNT;
  DELETE FROM public.ext_integration_settings WHERE kind = 'scim';
  PERFORM public.ext_audit('scim_setting_delete', 'ext_integration_setting', 'scim', NULL,
    jsonb_build_object('identities_removed', v_identities, 'group_links_removed', v_groups,
      'outbox_rows_removed', v_outbox),
    btrim(p_reason));
  RETURN jsonb_build_object('kind', 'scim', 'deleted', true, 'enabled', false,
    'config', '{}'::jsonb, 'has_secret', false,
    'identities_removed', v_identities, 'group_links_removed', v_groups,
    'outbox_rows_removed', v_outbox);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['scim_test_counts()', 'scim_event_emit(text, text, text)',
    'scim_delivery_log_json()', 'scim_setting_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_identity_owner', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.automation_event_outbox TO pmis_identity_owner;
  GRANT EXECUTE ON FUNCTION public.calc_require_admin(text, boolean),
    public.calc_require_reason(text), public.ext_require_enabled(text) TO pmis_identity_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.scim_test_counts(),
      public.scim_event_emit(text, text, text), public.scim_delivery_log_json(),
      public.scim_setting_delete(text) TO sham_app;
  END IF;
END $$;

-- Unified catalog registration (package 14, tab 3 identity): OFF by default.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'key')
     AND EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'value') THEN
    INSERT INTO public.settings_registry (key, value)
    SELECT 'integrations.connector.scim',
      '{"enabled": false, "tab": 3, "package": 14, "label_en": "SCIM provisioning", "label_ar": "تزويد SCIM"}'::jsonb
    WHERE NOT EXISTS (SELECT 1 FROM public.settings_registry
      WHERE key = 'integrations.connector.scim');
  END IF;
END $$;
