-- 202701021757_external_integrations_releases (FT-27 SCIM, FT-39 e-signature via integration, FT-34 ERP two-way sync,
-- FT-42 two-way tracker sync, FT-43 release management).
-- Mirror: db/sql/202701021757_external_integrations_releases.sql (kept identical).
--
-- External integrations are OFF by default: ext_integration_settings has no row until a System Admin saves one in
-- Settings, and every door below refuses while its kind is disabled. Secrets are stored only as the AES-256-GCM
-- envelope the API makes with the TOTP key; no read returns them. Release management is internal, so it is on
-- unless an admin turns it off in the same settings. All writes go through the audited doors below; the tables
-- are closed to the app role and guarded against direct writes. Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.ext_integration_settings (
  kind       text PRIMARY KEY CHECK (kind IN ('scim', 'esign', 'erp', 'jira', 'release')),
  enabled    boolean NOT NULL DEFAULT false,
  config     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object'),
  secret_enc text,
  version    integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid REFERENCES public.users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.scim_identities (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text NOT NULL UNIQUE CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 512),
  user_id     uuid NOT NULL UNIQUE REFERENCES public.users (id),
  user_name   text NOT NULL CHECK (char_length(btrim(user_name)) BETWEEN 1 AND 320),
  email       text NOT NULL CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  display_name text NOT NULL DEFAULT '',
  active      boolean NOT NULL DEFAULT true,
  attrs       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.esign_envelopes (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider            text NOT NULL DEFAULT 'generic',
  external_id         text UNIQUE,
  subject             text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 300),
  document_ref        text NOT NULL CHECK (char_length(btrim(document_ref)) BETWEEN 1 AND 1000),
  record_register     text,
  record_id           uuid,
  status              text NOT NULL DEFAULT 'draft'
                      CHECK (status IN ('draft', 'sent', 'delivered', 'completed', 'declined', 'voided', 'expired')),
  signers             jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(signers) = 'array'),
  certificate_ref     text,
  signed_document_ref text,
  last_error          text,
  created_by          uuid REFERENCES public.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  version             integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS public.sync_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  system           text NOT NULL CHECK (system IN ('erp', 'jira')),
  entity_type      text NOT NULL CHECK (entity_type IN ('task', 'record', 'site', 'contractor', 'invoice', 'document')),
  local_id         text NOT NULL CHECK (char_length(btrim(local_id)) BETWEEN 1 AND 200),
  external_id      text NOT NULL CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 512),
  external_key     text,
  direction        text NOT NULL DEFAULT 'two_way' CHECK (direction IN ('two_way', 'inbound', 'outbound')),
  status           text NOT NULL DEFAULT 'linked' CHECK (status IN ('linked', 'synced', 'conflict', 'error', 'paused')),
  local_version    text,
  external_version text,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_error       text,
  last_synced_at   timestamptz,
  created_by       uuid REFERENCES public.users (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (system, entity_type, local_id),
  UNIQUE (system, external_id)
);
CREATE TABLE IF NOT EXISTS public.sync_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  system       text NOT NULL CHECK (system IN ('erp', 'jira')),
  direction    text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  event_type   text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 120),
  external_id  text,
  link_id      uuid REFERENCES public.sync_links (id),
  dedup_key    text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  status       text NOT NULL DEFAULT 'received'
               CHECK (status IN ('received', 'queued', 'processed', 'sent', 'failed', 'conflict')),
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  note         text,
  received_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS sync_events_system_idx ON public.sync_events (system, received_at DESC);
CREATE TABLE IF NOT EXISTS public.releases (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  version_label text NOT NULL UNIQUE CHECK (char_length(btrim(version_label)) BETWEEN 1 AND 80),
  status        text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'released', 'archived')),
  target_date   date,
  released_at   timestamptz,
  notes         text NOT NULL DEFAULT '',
  created_by    uuid REFERENCES public.users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  version       integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS public.release_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id  uuid NOT NULL REFERENCES public.releases (id) ON DELETE CASCADE,
  item_type   text NOT NULL CHECK (item_type IN ('task', 'record', 'site', 'manual')),
  item_ref    text NOT NULL CHECK (char_length(btrim(item_ref)) BETWEEN 1 AND 300),
  title       text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'included' CHECK (status IN ('included', 'done', 'deferred', 'removed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (release_id, item_type, item_ref)
);

CREATE OR REPLACE FUNCTION public.ext_guarded() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_in_admin_path() OR current_user = 'pmis_identity_owner') THEN
    RAISE EXCEPTION 'permission denied: external integration tables change only through their audited functions (migration 4296)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ext_integration_settings', 'scim_identities', 'esign_envelopes', 'sync_links',
      'sync_events', 'releases', 'release_items'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;

-- Enabled state: external kinds are off until an admin saves an enabled row; release is on until turned off.
CREATE OR REPLACE FUNCTION public.ext_enabled(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((SELECT s.enabled FROM public.ext_integration_settings s WHERE s.kind = p_kind), p_kind = 'release')
$$;
CREATE OR REPLACE FUNCTION public.ext_require_enabled(p_kind text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.ext_enabled(p_kind) THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'This integration is off. A System Admin enables it in Settings first.'));
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.ext_can_read() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
      OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
      OR (public.app_actor() IS NOT NULL AND public.app_has_permission(public.app_actor(), 'sites', 'view'::"PermissionAction"))
$$;
CREATE OR REPLACE FUNCTION public.ext_can_write() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
      OR (public.app_actor() IS NOT NULL AND public.app_has_permission(public.app_actor(), 'sites', 'edit'::"PermissionAction"))
$$;
CREATE OR REPLACE FUNCTION public.ext_require_read() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.ext_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
END $$;
CREATE OR REPLACE FUNCTION public.ext_require_write() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.ext_can_write() THEN PERFORM public.wf_err('action_forbidden'); END IF;
END $$;


-- Audit rows for these doors, including the actor-less SCIM/webhook/callback doors (log_audit_write
-- refuses without a signed-in actor, so these doors insert their row directly, actor when there is one).
CREATE OR REPLACE FUNCTION public.ext_audit(p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES (p_action, p_entity_type, left(p_entity_id, 200), p_before, p_after, left(p_reason, 2000),
          public.app_actor());
END $$;

-- Settings (System Admin): the secret is never returned, only whether one is stored.
CREATE OR REPLACE FUNCTION public.ext_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', (
    SELECT jsonb_agg(jsonb_build_object(
      'kind', k.kind,
      'enabled', COALESCE(s.enabled, k.kind = 'release'),
      'config', COALESCE(s.config, '{}'::jsonb),
      'has_secret', s.secret_enc IS NOT NULL,
      'version', COALESCE(s.version, 0),
      'updated_at', s.updated_at) ORDER BY k.ord)
    FROM (VALUES ('scim', 1), ('esign', 2), ('erp', 3), ('jira', 4), ('release', 5)) AS k(kind, ord)
    LEFT JOIN public.ext_integration_settings s ON s.kind = k.kind));
END $$;

CREATE OR REPLACE FUNCTION public.ext_setting_save(p_kind text, p_enabled boolean, p_config jsonb,
  p_secret_enc text, p_clear_secret boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind NOT IN ('scim', 'esign', 'erp', 'jira', 'release') THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_enabled IS NULL OR p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled and a config object are required.'));
  END IF;
  SELECT * INTO cur FROM public.ext_integration_settings WHERE kind = p_kind FOR UPDATE;
  before := CASE WHEN cur.kind IS NULL THEN NULL ELSE
    jsonb_build_object('enabled', cur.enabled, 'config', cur.config, 'has_secret', cur.secret_enc IS NOT NULL) END;
  IF p_enabled AND p_kind <> 'release'
     AND COALESCE(p_secret_enc, CASE WHEN p_clear_secret THEN NULL ELSE cur.secret_enc END) IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'A secret is required before this integration can be enabled.'));
  END IF;
  INSERT INTO public.ext_integration_settings (kind, enabled, config, secret_enc, updated_by)
  VALUES (p_kind, p_enabled, p_config,
          CASE WHEN p_clear_secret THEN NULL ELSE p_secret_enc END, public.app_actor())
  ON CONFLICT (kind) DO UPDATE SET enabled = EXCLUDED.enabled, config = EXCLUDED.config,
    secret_enc = CASE WHEN p_clear_secret THEN NULL
                      WHEN p_secret_enc IS NOT NULL THEN p_secret_enc
                      ELSE public.ext_integration_settings.secret_enc END,
    version = public.ext_integration_settings.version + 1,
    updated_by = public.app_actor(), updated_at = now()
  RETURNING * INTO cur;
  PERFORM public.ext_audit('ext_integration_setting_save', 'ext_integration_setting', p_kind, before,
    jsonb_build_object('enabled', cur.enabled, 'config', cur.config, 'has_secret', cur.secret_enc IS NOT NULL),
    btrim(p_reason));
  RETURN jsonb_build_object('kind', cur.kind, 'enabled', cur.enabled, 'config', cur.config,
    'has_secret', cur.secret_enc IS NOT NULL, 'version', cur.version, 'updated_at', cur.updated_at);
END $$;

-- Server-only door: the API reads the encrypted secret to verify SCIM bearer tokens and webhook signatures, and to call the provider.
-- In-database proof: either a signed-in person with the integration write right, or the signed job context named ext_verify (no person; the API sets it for the
-- public SCIM and webhook checks). Any other session, including a signed-in person without the right, is refused.
CREATE OR REPLACE FUNCTION public.ext_setting_for(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
      RAISE EXCEPTION 'permission denied: the integration secret is read only by a signed job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.ext_require_write();
  END IF;
  RETURN (SELECT jsonb_build_object('kind', p_kind, 'enabled', public.ext_enabled(p_kind),
    'config', COALESCE(s.config, '{}'::jsonb), 'secret_enc', s.secret_enc)
  FROM (SELECT 1) one LEFT JOIN public.ext_integration_settings s ON s.kind = p_kind);
END $$;

-- SCIM (FT-27): the API verifies the bearer token against the stored secret before calling these doors.
CREATE OR REPLACE FUNCTION public.scim_identity_json(p public.scim_identities) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'external_id', p.external_id, 'user_id', p.user_id,
    'user_name', p.user_name, 'email', p.email, 'display_name', p.display_name, 'active', p.active,
    'status', (SELECT u.status::text FROM public.users u WHERE u.id = p.user_id),
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.scim_upsert(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ident public.scim_identities%ROWTYPE; u public.users%ROWTYPE;
  v_ext text := btrim(COALESCE(p_json->>'external_id', ''));
  v_mail text := lower(btrim(COALESCE(p_json->>'email', '')));
  v_name text := btrim(COALESCE(p_json->>'display_name', ''));
  v_active boolean := COALESCE((p_json->>'active')::boolean, true);
BEGIN
  -- Door rule: a public SCIM door runs only as its signed job; the API verifies the bearer token before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  IF v_ext = '' OR v_mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'external_id and a usable email are required.'));
  END IF;
  IF v_name = '' THEN v_name := split_part(v_mail, '@', 1); END IF;
  SELECT * INTO ident FROM public.scim_identities WHERE external_id = v_ext FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO u FROM public.users WHERE id = ident.user_id FOR UPDATE;
    UPDATE public.users SET display_name = left(v_name, 200),
      status = CASE WHEN NOT v_active THEN 'disabled'::"UserStatus"
                    WHEN u.status = 'disabled' THEN 'pending_assignment'::"UserStatus"
                    ELSE u.status END,
      updated_at = now() WHERE id = u.id;
    UPDATE public.scim_identities SET user_name = COALESCE(NULLIF(btrim(p_json->>'user_name'), ''), v_mail),
      email = v_mail, display_name = v_name, active = v_active,
      attrs = COALESCE(p_json->'attrs', '{}'::jsonb), updated_at = now()
      WHERE id = ident.id RETURNING * INTO ident;
  ELSE
    SELECT * INTO u FROM public.users WHERE lower(email) = v_mail FOR UPDATE;
    IF FOUND THEN
      IF EXISTS (SELECT 1 FROM public.scim_identities WHERE user_id = u.id) THEN
        PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is already linked to another SCIM identity.'));
      END IF;
      IF NOT v_active THEN
        UPDATE public.users SET status = 'disabled'::"UserStatus", updated_at = now() WHERE id = u.id;
      END IF;
    ELSE
      -- Provisioned accounts wait for an administrator assignment; SCIM never grants access by itself.
      INSERT INTO public.users (email, display_name, status, updated_at)
      VALUES (v_mail, left(v_name, 200),
              CASE WHEN v_active THEN 'pending_assignment'::"UserStatus" ELSE 'disabled'::"UserStatus" END, now())
      RETURNING * INTO u;
    END IF;
    INSERT INTO public.scim_identities (external_id, user_id, user_name, email, display_name, active, attrs)
    VALUES (v_ext, u.id, COALESCE(NULLIF(btrim(p_json->>'user_name'), ''), v_mail), v_mail, v_name, v_active,
            COALESCE(p_json->'attrs', '{}'::jsonb))
    RETURNING * INTO ident;
  END IF;
  PERFORM public.ext_audit('scim_identity_upsert', 'scim_identity', ident.id::text, NULL,
    jsonb_build_object('external_id', v_ext, 'email', v_mail, 'active', v_active), 'SCIM provisioning.');
  RETURN public.scim_identity_json(ident);
END $$;

CREATE OR REPLACE FUNCTION public.scim_get(p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ident public.scim_identities%ROWTYPE;
BEGIN
  -- Door rule: a public SCIM door runs only as its signed job; the API verifies the bearer token before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  SELECT * INTO ident FROM public.scim_identities
   WHERE external_id = p_id OR id::text = p_id LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.scim_identity_json(ident);
END $$;

CREATE OR REPLACE FUNCTION public.scim_list(p_filter_email text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Door rule: a public SCIM door runs only as its signed job; the API verifies the bearer token before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.scim_identity_json(i) ORDER BY i.email) FROM public.scim_identities i
     WHERE p_filter_email IS NULL OR i.email = lower(btrim(p_filter_email))), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.scim_deactivate(p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ident public.scim_identities%ROWTYPE;
BEGIN
  -- Door rule: a public SCIM door runs only as its signed job; the API verifies the bearer token before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  SELECT * INTO ident FROM public.scim_identities
   WHERE external_id = p_id OR id::text = p_id LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.users SET status = 'disabled'::"UserStatus", updated_at = now() WHERE id = ident.user_id;
  UPDATE public.scim_identities SET active = false, updated_at = now() WHERE id = ident.id RETURNING * INTO ident;
  PERFORM public.ext_audit('scim_identity_deactivate', 'scim_identity', ident.id::text, NULL,
    jsonb_build_object('external_id', ident.external_id, 'email', ident.email), 'SCIM deprovisioning.');
  RETURN public.scim_identity_json(ident);
END $$;

CREATE OR REPLACE FUNCTION public.scim_groups_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Door rule: a public SCIM door runs only as its signed job; the API verifies the bearer token before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', g.id, 'display_name', g.name,
      'members', COALESCE((SELECT jsonb_agg(gm.user_id) FROM public.group_members gm WHERE gm.group_id = g.id),
                           '[]'::jsonb)) ORDER BY g.name)
    FROM public.groups g WHERE g.is_active), '[]'::jsonb));
END $$;

-- E-signature (FT-39): envelopes sent through the configured provider; the signed copy and certificate
-- references come back on the provider callback. No native signing engine is built.
CREATE OR REPLACE FUNCTION public.esign_envelope_json(p public.esign_envelopes) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'provider', p.provider, 'external_id', p.external_id,
    'subject', p.subject, 'document_ref', p.document_ref, 'record_register', p.record_register,
    'record_id', p.record_id, 'status', p.status, 'signers', p.signers,
    'certificate_ref', p.certificate_ref, 'signed_document_ref', p.signed_document_ref,
    'last_error', p.last_error, 'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version)
$$;

CREATE OR REPLACE FUNCTION public.esign_create(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('esign');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.esign_envelopes (provider, subject, document_ref, record_register, record_id, signers, created_by)
  VALUES (COALESCE(NULLIF(btrim(p_json->>'provider'), ''), 'generic'), btrim(p_json->>'subject'),
          btrim(p_json->>'document_ref'), NULLIF(btrim(COALESCE(p_json->>'record_register', '')), ''),
          NULLIF(p_json->>'record_id', '')::uuid, COALESCE(p_json->'signers', '[]'::jsonb), public.app_actor())
  RETURNING * INTO row;
  PERFORM public.ext_audit('esign_envelope_create', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('subject', row.subject, 'provider', row.provider), btrim(p_reason));
  RETURN public.esign_envelope_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.esign_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.esign_envelope_json(e) ORDER BY e.created_at DESC)
    FROM public.esign_envelopes e), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.esign_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE;
BEGIN
  PERFORM public.ext_require_read();
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.esign_envelope_json(row);
END $$;

-- Server-only: records the provider send result (the API made the call with the stored secret).
CREATE OR REPLACE FUNCTION public.esign_mark_sent(p_id uuid, p_external_id text, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE;
BEGIN
  PERFORM public.ext_require_write();  -- in-DB proof: the signed-in actor may write integrations (admin check inside the database)
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.status <> 'draft' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a draft envelope can be sent.'));
  END IF;
  UPDATE public.esign_envelopes SET
    status = CASE WHEN p_error IS NULL THEN 'sent' ELSE 'draft' END,
    external_id = COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''), external_id),
    last_error = p_error, version = version + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO row;
  PERFORM public.ext_audit('esign_envelope_send', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'external_id', row.external_id, 'error', p_error),
    'E-signature provider send.');
  RETURN public.esign_envelope_json(row);
END $$;

-- Server-only: the provider callback (the API verified its HMAC signature first).
CREATE OR REPLACE FUNCTION public.esign_callback(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE; v_status text := lower(btrim(COALESCE(p_json->>'status', '')));
BEGIN
  -- Door rule: a public e-sign callback door runs only as its signed job; the API verifies the webhook signature before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed esign_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('esign');
  IF v_status NOT IN ('sent', 'delivered', 'completed', 'declined', 'voided', 'expired') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown envelope status.'));
  END IF;
  SELECT * INTO row FROM public.esign_envelopes WHERE external_id = btrim(p_json->>'external_id') FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  -- Replay closure: terminal states (incl. declined) never change; status never regresses; same status is a no-op.
  IF row.status IN ('completed', 'declined', 'voided', 'expired') AND row.status <> v_status THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The envelope is already closed.'));
  END IF;
  IF row.status = v_status
     AND COALESCE(NULLIF(btrim(COALESCE(p_json->>'certificate_ref', '')), ''), row.certificate_ref) IS NOT DISTINCT FROM row.certificate_ref
     AND COALESCE(NULLIF(btrim(COALESCE(p_json->>'signed_document_ref', '')), ''), row.signed_document_ref) IS NOT DISTINCT FROM row.signed_document_ref THEN
    RETURN public.esign_envelope_json(row);
  END IF;
  IF (CASE row.status WHEN 'draft' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 ELSE 3 END)
     > (CASE v_status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 ELSE 3 END) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The envelope status cannot go backwards.'));
  END IF;
  UPDATE public.esign_envelopes SET status = v_status,
    certificate_ref = COALESCE(NULLIF(btrim(COALESCE(p_json->>'certificate_ref', '')), ''), certificate_ref),
    signed_document_ref = COALESCE(NULLIF(btrim(COALESCE(p_json->>'signed_document_ref', '')), ''), signed_document_ref),
    last_error = NULL, version = version + 1, updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
  PERFORM public.ext_audit('esign_envelope_callback', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', row.status), 'E-signature provider callback.');
  RETURN public.esign_envelope_json(row);
END $$;

-- Two-way sync (FT-34 ERP, FT-42 tracker): links plus a deduplicated event log in both directions.
CREATE OR REPLACE FUNCTION public.sync_link_json(p public.sync_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'system', p.system, 'entity_type', p.entity_type,
    'local_id', p.local_id, 'external_id', p.external_id, 'external_key', p.external_key,
    'direction', p.direction, 'status', p.status, 'local_version', p.local_version,
    'external_version', p.external_version, 'payload', p.payload, 'last_error', p.last_error,
    'last_synced_at', p.last_synced_at, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.sync_link_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.sync_links%ROWTYPE; v_system text := lower(btrim(COALESCE(p_json->>'system', '')));
BEGIN
  PERFORM public.ext_require_enabled(v_system);
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key, direction,
    local_version, external_version, payload, created_by)
  VALUES (v_system, p_json->>'entity_type', btrim(p_json->>'local_id'), btrim(p_json->>'external_id'),
          NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
          COALESCE(NULLIF(p_json->>'direction', ''), 'two_way'),
          NULLIF(p_json->>'local_version', ''), NULLIF(p_json->>'external_version', ''),
          COALESCE(p_json->'payload', '{}'::jsonb), public.app_actor())
  ON CONFLICT (system, entity_type, local_id) DO UPDATE SET
    external_id = EXCLUDED.external_id, external_key = EXCLUDED.external_key,
    direction = EXCLUDED.direction, local_version = EXCLUDED.local_version,
    payload = EXCLUDED.payload, status = 'linked', last_error = NULL, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('sync_link_save', 'sync_link', row.id::text, NULL,
    jsonb_build_object('system', row.system, 'entity_type', row.entity_type,
                       'local_id', row.local_id, 'external_id', row.external_id), btrim(p_reason));
  RETURN public.sync_link_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.sync_links_json(p_system text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.sync_link_json(l) ORDER BY l.updated_at DESC) FROM public.sync_links l
     WHERE l.system = p_system), '[]'::jsonb),
    'events', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'direction', e.direction, 'event_type', e.event_type,
      'external_id', e.external_id, 'status', e.status, 'note', e.note, 'received_at', e.received_at)
      ORDER BY e.received_at DESC)
    FROM (SELECT * FROM public.sync_events WHERE system = p_system ORDER BY received_at DESC LIMIT 50) e),
    '[]'::jsonb));
END $$;

-- Server-only inbound door: the API verified the webhook HMAC first. A redelivery is a duplicate, never
-- processed twice; an event based on a stale external version is a conflict, never silently applied.
CREATE OR REPLACE FUNCTION public.sync_event_inbound(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_system text := lower(btrim(COALESCE(p_json->>'system', '')));
  ev public.sync_events%ROWTYPE; link public.sync_links%ROWTYPE; v_status text := 'processed'; v_note text;
BEGIN
  -- Door rule: a public inbound sync door runs only as its signed job; the API verifies the webhook signature before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sync_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sync_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled(v_system);
  INSERT INTO public.sync_events (system, direction, event_type, external_id, dedup_key, payload)
  VALUES (v_system, 'inbound', COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'update'),
          NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''), btrim(p_json->>'dedup_key'),
          COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  SELECT * INTO link FROM public.sync_links
   WHERE system = v_system AND external_id = btrim(COALESCE(p_json->>'external_id', '')) FOR UPDATE;
  IF NOT FOUND AND NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '') IS NOT NULL
     AND NULLIF(p_json->>'entity_type', '') IS NOT NULL THEN
    INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key, payload)
    VALUES (v_system, p_json->>'entity_type', btrim(p_json->>'local_id'),
            btrim(p_json->>'external_id'), NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
            COALESCE(p_json->'payload', '{}'::jsonb))
    ON CONFLICT (system, entity_type, local_id) DO UPDATE SET updated_at = now()
    RETURNING * INTO link;
  END IF;
  IF link.id IS NULL THEN
    v_note := 'unlinked: no sync link for this external id';
  ELSIF NULLIF(p_json->>'base_version', '') IS NOT NULL AND link.external_version IS NOT NULL
        AND p_json->>'base_version' <> link.external_version THEN
    v_status := 'conflict';
    v_note := 'stale base version; the link needs a manual decision';
    UPDATE public.sync_links SET status = 'conflict', last_error = v_note, updated_at = now() WHERE id = link.id;
  ELSE
    UPDATE public.sync_links SET status = 'synced', last_error = NULL, last_synced_at = now(),
      external_version = COALESCE(NULLIF(p_json->>'external_version', ''), external_version),
      external_key = COALESCE(NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''), external_key),
      payload = payload || COALESCE(p_json->'payload', '{}'::jsonb), updated_at = now()
      WHERE id = link.id RETURNING * INTO link;
    v_note := 'applied to link ' || link.id::text;
  END IF;
  UPDATE public.sync_events SET status = v_status, note = v_note, link_id = link.id,
    processed_at = now() WHERE id = ev.id RETURNING * INTO ev;
  PERFORM public.ext_audit('sync_event_inbound', 'sync_event', ev.id::text, NULL,
    jsonb_build_object('system', v_system, 'status', v_status, 'external_id', ev.external_id),
    'Inbound sync webhook.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id, 'status', v_status,
    'note', v_note, 'link_id', link.id);
END $$;

-- Outbound push record (System Admin): the API then calls the provider and marks the result.
CREATE OR REPLACE FUNCTION public.sync_event_outbound(p_link uuid, p_dedup text, p_payload jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.sync_links%ROWTYPE; ev public.sync_events%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO link FROM public.sync_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_require_enabled(link.system);
  IF link.direction = 'inbound' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This link is inbound only.'));
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type, external_id, link_id, dedup_key, status, payload)
  VALUES (link.system, 'outbound', 'push', link.external_id, link.id, p_dedup, 'queued',
          COALESCE(p_payload, '{}'::jsonb))
  RETURNING * INTO ev;
  PERFORM public.ext_audit('sync_event_outbound', 'sync_event', ev.id::text, NULL,
    jsonb_build_object('system', link.system, 'external_id', link.external_id), btrim(p_reason));
  RETURN jsonb_build_object('event_id', ev.id, 'system', link.system, 'external_id', link.external_id,
    'external_key', link.external_key, 'entity_type', link.entity_type, 'local_id', link.local_id,
    'status', ev.status);
END $$;

CREATE OR REPLACE FUNCTION public.sync_event_mark(p_event uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev public.sync_events%ROWTYPE;
BEGIN
  PERFORM public.ext_require_write();  -- in-DB proof: the signed-in actor may write integrations (admin check inside the database)
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.sync_events SET status = p_status, note = p_note, processed_at = now()
   WHERE id = p_event RETURNING * INTO ev;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF ev.link_id IS NOT NULL THEN
    UPDATE public.sync_links SET
      status = CASE WHEN p_status = 'sent' THEN 'synced' ELSE 'error' END,
      last_error = CASE WHEN p_status = 'sent' THEN NULL ELSE p_note END,
      last_synced_at = CASE WHEN p_status = 'sent' THEN now() ELSE last_synced_at END,
      updated_at = now() WHERE id = ev.link_id;
  END IF;
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status, 'note', ev.note);
END $$;

-- Release management (FT-43): versions grouping work, with a hub summary. Internal: on unless turned off.
CREATE OR REPLACE FUNCTION public.release_json(p public.releases) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'name', p.name, 'version_label', p.version_label,
    'status', p.status, 'target_date', p.target_date, 'released_at', p.released_at, 'notes', p.notes,
    'version', p.version, 'created_at', p.created_at, 'updated_at', p.updated_at,
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item_type', i.item_type,
        'item_ref', i.item_ref, 'title', i.title, 'status', i.status) ORDER BY i.created_at)
      FROM public.release_items i WHERE i.release_id = p.id), '[]'::jsonb),
    'item_counts', COALESCE((SELECT jsonb_object_agg(s.status, s.n) FROM
      (SELECT status, count(*) AS n FROM public.release_items WHERE release_id = p.id GROUP BY status) s),
      '{}'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.releases_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.release_json(r) ORDER BY r.created_at DESC) FROM public.releases r),
    '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.release_hub_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object(
    'by_status', COALESCE((SELECT jsonb_object_agg(s.status, s.n) FROM
      (SELECT status, count(*) AS n FROM public.releases GROUP BY status) s), '{}'::jsonb),
    'next_release', (SELECT public.release_json(r) FROM public.releases r
      WHERE r.status IN ('planned', 'in_progress')
      ORDER BY r.target_date NULLS LAST, r.created_at LIMIT 1),
    'open_items', (SELECT count(*) FROM public.release_items i
      JOIN public.releases r ON r.id = i.release_id
      WHERE r.status IN ('planned', 'in_progress') AND i.status = 'included'));
END $$;

CREATE OR REPLACE FUNCTION public.release_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.releases%ROWTYPE; v_status text := COALESCE(NULLIF(p_json->>'status', ''), 'planned');
BEGIN
  PERFORM public.ext_require_enabled('release');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF v_status NOT IN ('planned', 'in_progress', 'released', 'archived') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown release status.'));
  END IF;
  IF NULLIF(p_json->>'id', '') IS NOT NULL THEN
    SELECT * INTO row FROM public.releases WHERE id = (p_json->>'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    UPDATE public.releases SET name = btrim(p_json->>'name'), version_label = btrim(p_json->>'version_label'),
      status = v_status, target_date = NULLIF(p_json->>'target_date', '')::date,
      notes = COALESCE(p_json->>'notes', ''),
      released_at = CASE WHEN v_status = 'released' THEN COALESCE(released_at, now()) ELSE released_at END,
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
  ELSE
    INSERT INTO public.releases (name, version_label, status, target_date, notes, released_at, created_by)
    VALUES (btrim(p_json->>'name'), btrim(p_json->>'version_label'), v_status,
            NULLIF(p_json->>'target_date', '')::date, COALESCE(p_json->>'notes', ''),
            CASE WHEN v_status = 'released' THEN now() END, public.app_actor())
    RETURNING * INTO row;
  END IF;
  PERFORM public.ext_audit('release_save', 'release', row.id::text, NULL,
    jsonb_build_object('version_label', row.version_label, 'status', row.status), btrim(p_reason));
  RETURN public.release_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.release_item_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rel public.releases%ROWTYPE; item public.release_items%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('release');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO rel FROM public.releases WHERE id = (p_json->>'release_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF rel.status IN ('released', 'archived') THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'A released or archived release no longer changes.'));
  END IF;
  INSERT INTO public.release_items (release_id, item_type, item_ref, title, status)
  VALUES (rel.id, p_json->>'item_type', btrim(p_json->>'item_ref'), COALESCE(p_json->>'title', ''),
          COALESCE(NULLIF(p_json->>'status', ''), 'included'))
  ON CONFLICT (release_id, item_type, item_ref) DO UPDATE SET
    title = EXCLUDED.title, status = EXCLUDED.status, updated_at = now()
  RETURNING * INTO item;
  PERFORM public.ext_audit('release_item_save', 'release', rel.id::text, NULL,
    jsonb_build_object('item_type', item.item_type, 'item_ref', item.item_ref, 'status', item.status),
    btrim(p_reason));
  RETURN public.release_json(rel);
END $$;

-- Data reset: KEEP (integration configuration, identity links, sync/envelope history and releases are
-- organisation records and audit history, like the API tokens).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('ext_integration_settings' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker ||
      '''ext_integration_settings'', ''scim_identities'', ''esign_envelopes'', ''sync_links'', ' ||
      '''sync_events'', ''releases'', ''release_items'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ext_guarded()', 'ext_enabled(text)', 'ext_require_enabled(text)',
      'ext_can_read()', 'ext_can_write()', 'ext_require_read()', 'ext_require_write()',
      'ext_audit(text,text,text,jsonb,jsonb,text)',
      'ext_settings_json()', 'ext_setting_save(text,boolean,jsonb,text,boolean,text)', 'ext_setting_for(text)',
      'scim_identity_json(scim_identities)', 'scim_upsert(jsonb)', 'scim_get(text)', 'scim_list(text)',
      'scim_deactivate(text)', 'scim_groups_json()',
      'esign_envelope_json(esign_envelopes)', 'esign_create(jsonb,text)', 'esign_list()', 'esign_get(uuid)',
      'esign_mark_sent(uuid,text,text)', 'esign_callback(jsonb)',
      'sync_link_json(sync_links)', 'sync_link_save(jsonb,text)', 'sync_links_json(text)',
      'sync_event_inbound(jsonb)', 'sync_event_outbound(uuid,text,jsonb,text)',
      'sync_event_mark(uuid,text,text)',
      'release_json(releases)', 'releases_json()', 'release_hub_json()',
      'release_save(jsonb,text)', 'release_item_save(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  -- SCIM writes users, so its doors belong to the identity owner (the only writer the users guard allows).
  FOREACH f IN ARRAY ARRAY['scim_identity_json(scim_identities)', 'scim_upsert(jsonb)', 'scim_get(text)',
      'scim_list(text)', 'scim_deactivate(text)', 'scim_groups_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON public.scim_identities TO pmis_identity_owner;
  GRANT SELECT ON public.groups, public.group_members, public.ext_integration_settings TO pmis_identity_owner;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_audit(text, text, text, jsonb, jsonb, text),
    wf_err(text, jsonb) TO pmis_identity_owner;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION ext_settings_json(),
      ext_setting_save(text, boolean, jsonb, text, boolean, text), ext_setting_for(text),
      scim_upsert(jsonb), scim_get(text), scim_list(text), scim_deactivate(text), scim_groups_json(),
      esign_create(jsonb, text), esign_list(), esign_get(uuid), esign_mark_sent(uuid, text, text),
      esign_callback(jsonb), sync_link_save(jsonb, text), sync_links_json(text), sync_event_inbound(jsonb),
      sync_event_outbound(uuid, text, jsonb, text), sync_event_mark(uuid, text, text),
      releases_json(), release_hub_json(), release_save(jsonb, text), release_item_save(jsonb, text)
      TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations',
          'tables', jsonb_build_array('ext_integration_settings', 'scim_identities', 'esign_envelopes',
            'sync_links', 'sync_events', 'releases', 'release_items')),
        'FT-27/FT-39/FT-34/FT-42/FT-43: external integrations and release management (migration 4296).');
