-- 202701021409_esign_envelope_lifecycle: e-signature provider-specific auth + test-send and the
-- complete envelope lifecycle, as one migration record. Renumbered on the restack onto main
-- dd59aaa26c5e: 9627 is taken on main by 9627_custom_channel_dispatch; then renumbered
-- again from 12311 (positions_catalogue on main), after 12312 trust_core (#1536) and
-- 12313 daily_plan_photo_read_doors (#4065), so both e-sign parts land together as 12314,
-- provider auth first, then the lifecycle on top of it.
-- Mirror: db/sql/202701021409_esign_envelope_lifecycle.sql (kept identical to this file).
-- Assurance bridge to the trust core (12312, applied before this file
-- lexicographically): envelope creation resolves the central trust policy for
-- the same scope and never runs below its floor, freezing that policy into the
-- snapshot; a landed completion writes a 'signed' row into the unified trust
-- evidence log at assurance 2/3 bound to the landed hash, which is what
-- trust_gate (1453) reads; void/supersede of a completed envelope writes the
-- terminal evidence row that closes the gate again. 1453 applies after this
-- file, so nothing here references document_signoffs at DDL time.
--
-- Part 1 of 2: provider-specific auth + test-send (FT-39 audit gap #3).
--
-- WHAT THIS CHANGES. The e-sign provider auth is modelled instead of one generic bearer POST, and an
-- admin can validate the configured credentials without sending anything.
--   * Settings: no database change is needed for the provider fields themselves. The setting config is
--     a jsonb object (ext_setting_save takes any config object), so the new esign fields live in the API
--     validation (configSchema) and flow through ext_settings_json() unchanged: provider (docusign,
--     dropbox_sign, generic — already stored), esign_account_id (the DocuSign account ID / Dropbox Sign
--     account ID), esign_auth_mode (bearer, oauth_client_credentials, oauth_jwt), esign_oauth_client_id
--     (the DocuSign integration key / OAuth client id), esign_oauth_token_url, esign_oauth_scope and
--     esign_oauth_user_id (the DocuSign user id impersonated by the JWT grant), esign_userinfo_url (the
--     endpoint test-send validates against; provider defaults apply when it is left out). The stored
--     secret stays the single encrypted slot and is never returned: plain text is the provider API key /
--     bearer token; a JSON envelope {"api_key", "oauth_client_secret?"} holds the API key plus the OAuth
--     client secret (or the RSA private key for the JWT grant) when an OAuth mode needs both.
--     Enabling with an OAuth mode requires the fields that mode needs (service check); the JWT mode is
--     DocuSign-only (Dropbox Sign has no JWT grant: API key, or an OAuth authorization-code flow that is
--     not modelled here). The integration stays OFF by default.
--   * Auth: bearer mode keeps the current behaviour for generic providers (Authorization: Bearer), sends
--     HTTP Basic with the API key as the username for Dropbox Sign, and for DocuSign uses the bearer
--     access token. oauth_client_credentials exchanges client_id + client secret at the configured token
--     URL; oauth_jwt signs a RS256 JWT (iss = client id, sub = configured user id, aud = token-URL origin)
--     and exchanges it with the jwt-bearer grant. Both then call the provider with the access token.
--     sendEnvelope() posts to the same admin-configured base_url + push_path with the same envelope body,
--     plus provider and account_id, so a provider failure still keeps the draft with the error.
--   * Test-send: POST /integrations/esign/test-send (admin, reason, audited) resolves the provider auth
--     exactly as sendEnvelope does, then calls the validation endpoint (the configured esign_userinfo_url,
--     else DocuSign {token-URL origin}/oauth/userinfo, else Dropbox Sign https://api.hellosign.com/v3/account;
--     generic providers need an explicit esign_userinfo_url) with a GET and records the run. No envelope
--     is created, no document is sent, and no secret or token is ever returned or logged. The run is
--     listed by GET /integrations/esign/tests.
--   * Links: esign_test_runs rows link to the setting by provider + auth_mode + account_id (the same
--     values the admin entered; no foreign key to ext_integration_settings, so a settings change never
--     blocks the test history) and to the provider account named in the provider answer when the provider
--     returns one (DocuSign accounts[0].account_id, Dropbox Sign account.account_id), which is recorded
--     as evidence next to the configured account id. No foreign key to esign_envelopes: a test-send
--     validates credentials, it does not send an envelope.
--   * Relations: endpoint_host holds only the host of the validation endpoint (never a URL with a secret
--     or a token); error holds only the failure class (provider answered N, provider request failed,
--     provider URL refused, no validation endpoint configured, provider signing key cannot be read).
--   * Triggers: test-send is the single firing point (the audited admin endpoint above); no silent
--     auto-test is wired into any flow; no background job is added.
--   * Input: the stored esign setting (enabled, config, decrypted secret envelope) plus the admin reason.
--     Output: one esign_test_runs row (ok true/false with the error when failed) returned to the caller.
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations (9619-9622):
-- no kind is added or changed, and the only shared function patched is data_reset_plan(), appended to
-- its KEEP list from the live definition the same way 9619 does, so no other table is ever dropped.

-- Fresh-install prerequisites (lexicographic replay): migrations apply in
-- lexicographic name order, so this file (12314) replays BEFORE
-- 4296_external_integrations_releases, which originally created
-- ext_integration_settings, esign_envelopes and the ext_* door helpers this
-- file builds on. The definitions below are byte-identical to 4296; on a
-- fresh install they let this file apply in full, and 4296 later re-installs
-- the same tables (IF NOT EXISTS) and helpers (CREATE OR REPLACE) unchanged.
-- 4296 also re-installs its original esign envelope doors, overwriting the
-- lifecycle doors below on a fresh install, so 202701021410_esign_late_binding
-- (which sorts after 4296/9178/9619) restores the lifecycle doors as final.
-- On an existing database where 4296 already applied, every statement here
-- is a no-op or an identical replacement. The guarded trigger on
-- esign_envelopes itself is deliberately NOT created here (4296 creates it):
-- the signer backfill below updates envelopes as the migration runner.
CREATE TABLE IF NOT EXISTS public.ext_integration_settings (
  kind       text PRIMARY KEY CHECK (kind IN ('scim', 'esign', 'erp', 'jira', 'release')),
  enabled    boolean NOT NULL DEFAULT false,
  config     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object'),
  secret_enc text,
  version    integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid REFERENCES public.users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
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
CREATE OR REPLACE FUNCTION public.ext_guarded() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_in_admin_path() OR current_user = 'sham_identity_owner') THEN
    RAISE EXCEPTION 'permission denied: external integration tables change only through their audited functions (migration 4296)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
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
CREATE OR REPLACE FUNCTION public.ext_audit(p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES (p_action, p_entity_type, left(p_entity_id, 200), p_before, p_after, left(p_reason, 2000),
          public.app_actor());
END $$;
DO $$
DECLARE t text; f text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ext_integration_settings', 'esign_envelopes'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO sham_definer, sham_identity_owner, sham_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['ext_guarded()', 'ext_enabled(text)', 'ext_require_enabled(text)',
      'ext_can_read()', 'ext_can_write()', 'ext_require_read()', 'ext_require_write()',
      'ext_audit(text,text,text,jsonb,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS public.esign_test_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider     text NOT NULL CHECK (provider IN ('docusign', 'dropbox_sign', 'generic')),
  auth_mode    text NOT NULL CHECK (auth_mode IN ('bearer', 'oauth_client_credentials', 'oauth_jwt')),
  account_id   text CHECK (account_id IS NULL OR char_length(btrim(account_id)) BETWEEN 1 AND 200),
  endpoint_host text NOT NULL CHECK (char_length(btrim(endpoint_host)) BETWEEN 1 AND 253),
  ok           boolean NOT NULL,
  error        text CHECK (error IS NULL OR char_length(error) <= 500),
  tested_by    uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS esign_test_runs_created_idx ON public.esign_test_runs (created_at DESC);
CREATE INDEX IF NOT EXISTS esign_test_runs_provider_idx ON public.esign_test_runs (provider, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['esign_test_runs'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
  END LOOP;
END $$;

-- Row-level security (9178 pattern): the table is closed to sham_app by grants AND by RLS.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['esign_test_runs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO sham_definer, sham_identity_owner, sham_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, sham_app' ELSE 'sham_app' END);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.esign_test_json(p public.esign_test_runs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'provider', p.provider, 'auth_mode', p.auth_mode,
    'account_id', p.account_id, 'endpoint_host', p.endpoint_host, 'ok', p.ok,
    'error', p.error, 'tested_by', p.tested_by, 'created_at', p.created_at)
$$;

-- Server-only: records one test-send run (the API resolved the provider auth and called the provider first).
CREATE OR REPLACE FUNCTION public.esign_test_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_test_runs%ROWTYPE;
BEGIN
  -- No ext_require_enabled: the connection test runs before activation (off,
  -- entered data probed as stored) and after it; write right + reason gate it.
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF COALESCE(p_json->>'provider', '') NOT IN ('docusign', 'dropbox_sign', 'generic') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown e-sign provider.'));
  END IF;
  IF COALESCE(p_json->>'auth_mode', '') NOT IN ('bearer', 'oauth_client_credentials', 'oauth_jwt') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown e-sign sign-in mode.'));
  END IF;
  IF NULLIF(btrim(COALESCE(p_json->>'endpoint_host', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A validation endpoint host is required.'));
  END IF;
  IF COALESCE(p_json->>'ok', '') NOT IN ('true', 'false') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The test result is required.'));
  END IF;
  INSERT INTO public.esign_test_runs (provider, auth_mode, account_id, endpoint_host, ok, error, tested_by)
  VALUES (btrim(p_json->>'provider'), btrim(p_json->>'auth_mode'),
          NULLIF(btrim(COALESCE(p_json->>'account_id', '')), ''),
          btrim(p_json->>'endpoint_host'), (p_json->>'ok')::boolean,
          NULLIF(left(COALESCE(p_json->>'error', ''), 500), ''), public.app_actor())
  RETURNING * INTO row;
  PERFORM public.ext_audit('esign_test_record', 'esign_test_run', row.id::text, NULL,
    jsonb_build_object('provider', row.provider, 'auth_mode', row.auth_mode,
                       'account_id', row.account_id, 'endpoint_host', row.endpoint_host,
                       'ok', row.ok, 'error', row.error), btrim(p_reason));
  RETURN public.esign_test_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.esign_tests_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.esign_test_json(t) ORDER BY t.created_at DESC)
    FROM (SELECT * FROM public.esign_test_runs ORDER BY created_at DESC LIMIT 200) t), '[]'::jsonb));
END $$;

-- Data reset: KEEP (test history is organisation audit history, like the envelopes themselves).
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021409_esign_envelope_lifecycle).
SELECT public.cat_reset_table_upsert('esign_test_runs', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021409_esign_envelope_lifecycle)');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['esign_test_json(esign_test_runs)', 'esign_test_record(jsonb,text)',
      'esign_tests_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_audit(text, text, text, jsonb, jsonb, text),
    wf_err(text, jsonb) TO sham_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION esign_test_record(jsonb, text), esign_tests_json()
      TO sham_app;
  END IF;
END $$;


-- ---------------------------------------------------------------------------
-- Part 2 of 2: the complete envelope lifecycle on top of FT-39 (4296) and
-- part 1 above. Items 8, 10 and 5 of the trust/signing unification proposal.
-- ---------------------------------------------------------------------------
--
-- WHAT THIS BUILDS
--   * Envelope lifecycle over engines/document-esign.ts vocabulary: signers as rows (sequence,
--     sequential or parallel routing, quorum), deadline (expires_at), reminders (interval, cap,
--     next/last), void and supersede (void never erases; a replacement links both ways and
--     re-requests signing), and a frozen policy snapshot per envelope.
--   * Provider webhook: the API verifies the HMAC signature and timestamp before this door; the
--     door itself is idempotent (esign_webhook_events, one row per provider + idempotency key,
--     bound to the signed payload hash). A forged call never reaches here (401 in the API); a
--     duplicate returns the envelope unchanged with duplicate=true; a late call (past the
--     deadline, or after void/supersede/decline/expiry) is rejected and recorded; an
--     out-of-order sequential signer is rejected. A completed envelope lands its signed copy
--     exactly once as a new version of the slot file group (slot:<uuid> refs); record:/legacy
--     refs record the signed reference and certificate with landing not_applicable.
--   * Provider adapter per scope (global / party / project / document_type / role): each adapter
--     carries its own provider, config and encrypted secret slot. Resolution is
--     party > project > document_type > role > global. Disabling an adapter (or the global
--     esign setting) blocks NEW envelopes and sends only: existing envelopes stay readable,
--     verifiable (esign_verify) and completable by a signed provider callback, so switching a
--     provider off never invalidates evidence already created.
--   * Flexible settings (esign_policy_rules, same scope precedence): enabled, requirement
--     (mandatory / optional / conditional), assurance level 0..3 (0 uploader attestation,
--     1 internal seal + re-authentication, 2 provider esign, 3 PAdES + timestamp), routing,
--     quorum, expiry days, reminder interval/cap, second approver for void. Defaults are
--     fail-closed: mandatory, assurance 2. An envelope may raise assurance or tighten the
--     deadline, never lower a mandatory requirement or the assurance floor.
--   * Relations/triggers: every transition writes audit (ext_audit) and notifies the creator and
--     known signer users through the central notify() door (1097); completion lands the signed
--     version and moves the slot to uploaded (approval itself stays with the approval engine);
--     void/supersede block later reliance (esign_verify reports valid=false with the reason);
--     esign_sweep() expires overdue envelopes and fires due reminders.
--   * Steering-committee binding (#4050 consumer): an envelope may be bound to one frozen
--     steering decision version (steering_decision_id + submission + decision/evidence-pack
--     fingerprints, document_sha256 = decision_sha256). Completion writes trust_event for the
--     steering register to consume; approval itself stays with that register, never with the
--     envelope. digitally_signed is reported only on a valid verification over the same
--     fingerprint (completed + quorum + landed/not_applicable + assurance >= 2; assurance 3
--     additionally needs cryptographic PAdES verification of the landed PDF). One live
--     envelope per steering decision: a repeat create returns it, a different fingerprint
--     for the same decision is refused as a tampered/new version needing supersede.
--   * Approval-level journey (PRINCE2/PMBOK best practice, continuous levels with flowing
--     inputs/outputs/channels): raise (create+send) -> appears to the active signer level ->
--     action (sign/decline) -> return (decline/void/expiry/supersede returns the envelope to
--     the raising level with a reason) -> the lower level sees the state and the approving
--     entity (esign_verify.approval: level, provider, signed signers, quorum) -> automatic
--     effect (signed copy lands as a slot version, slot moves to uploaded for the approval
--     engine) -> central notification with a link at every step. approval_level is a policy
--     setting per scope, frozen on the envelope.
--   * Full automation, no manual middle step: policy auto_send sends on creation; the hourly
--     esign_sweep job (job_registry switch, JobsService policy tick) expires overdue rounds,
--     fires reminders through the provider, escalates once when reminders are exhausted or
--     landing failed, retries pending landings, and auto-supersedes an expired envelope when
--     policy allows (bounded by auto_resend_max) so the replacement is raised and sent without
--     a person. Humans decide only at decision points: sign, decline, void, policy/settings.
-- Additive and safe to repeat. Existing envelopes are backfilled: signer rows from the jsonb,
-- routing parallel, quorum = signer count, policy snapshot marked legacy.

-- ---------------------------------------------------------------------------
-- 1. Tables: adapters, policy rules, signers, webhook events; envelope columns
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.esign_provider_adapters (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind  text NOT NULL CHECK (scope_kind IN ('global', 'party', 'project', 'document_type', 'role')),
  scope_id    text NOT NULL DEFAULT '' CHECK (char_length(scope_id) <= 200),
  provider    text NOT NULL CHECK (provider IN ('docusign', 'dropbox_sign', 'generic')),
  enabled     boolean NOT NULL DEFAULT false,
  config      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object'),
  secret_enc  text,
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope_kind, scope_id),
  CHECK ((scope_kind = 'global') = (scope_id = ''))
);
CREATE TABLE IF NOT EXISTS public.esign_policy_rules (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind              text NOT NULL CHECK (scope_kind IN ('global', 'party', 'project', 'document_type', 'role')),
  scope_id                text NOT NULL DEFAULT '' CHECK (char_length(scope_id) <= 200),
  enabled                 boolean,
  requirement             text CHECK (requirement IS NULL OR requirement IN ('mandatory', 'optional', 'conditional')),
  assurance_level         integer CHECK (assurance_level IS NULL OR assurance_level BETWEEN 0 AND 3),
  routing_mode            text CHECK (routing_mode IS NULL OR routing_mode IN ('sequential', 'parallel')),
  quorum                  integer CHECK (quorum IS NULL OR quorum BETWEEN 1 AND 20),
  expiry_days             integer CHECK (expiry_days IS NULL OR expiry_days BETWEEN 1 AND 365),
  reminder_interval_hours integer CHECK (reminder_interval_hours IS NULL OR reminder_interval_hours BETWEEN 1 AND 720),
  max_reminders           integer CHECK (max_reminders IS NULL OR max_reminders BETWEEN 0 AND 20),
  void_requires_second    boolean,
  approval_level          text CHECK (approval_level IS NULL OR char_length(approval_level) <= 80),
  auto_send               boolean,
  escalate_after_reminders integer CHECK (escalate_after_reminders IS NULL OR escalate_after_reminders BETWEEN 0 AND 20),
  auto_supersede_on_expiry boolean,
  auto_resend_max         integer CHECK (auto_resend_max IS NULL OR auto_resend_max BETWEEN 0 AND 5),
  version                 integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by              uuid REFERENCES public.users (id),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope_kind, scope_id),
  CHECK ((scope_kind = 'global') = (scope_id = ''))
);
CREATE TABLE IF NOT EXISTS public.esign_signers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  envelope_id        uuid NOT NULL REFERENCES public.esign_envelopes (id),
  seq                integer NOT NULL CHECK (seq BETWEEN 1 AND 20),
  name               text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  email              text NOT NULL CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  role               text CHECK (role IS NULL OR char_length(role) <= 60),
  user_id            uuid REFERENCES public.users (id),
  status             text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'active', 'signed', 'declined', 'expired', 'voided', 'not_required')),
  provider_signer_id text CHECK (provider_signer_id IS NULL OR char_length(provider_signer_id) <= 512),
  signed_at          timestamptz,
  declined_at        timestamptz,
  decline_reason     text CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 1000),
  reminded_at        timestamptz,
  reminder_count     integer NOT NULL DEFAULT 0 CHECK (reminder_count >= 0),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (envelope_id, seq),
  UNIQUE (envelope_id, email)
);
CREATE INDEX IF NOT EXISTS esign_signers_envelope_idx ON public.esign_signers (envelope_id, seq);
CREATE TABLE IF NOT EXISTS public.esign_webhook_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider        text NOT NULL CHECK (char_length(btrim(provider)) BETWEEN 1 AND 60),
  idempotency_key text NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 512),
  payload_hash    text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  envelope_id     uuid REFERENCES public.esign_envelopes (id),
  external_id     text CHECK (external_id IS NULL OR char_length(external_id) <= 512),
  event_type      text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 80),
  outcome         text NOT NULL CHECK (outcome IN ('processed', 'rejected')),
  detail          text CHECK (detail IS NULL OR char_length(detail) <= 500),
  received_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, idempotency_key)
);
CREATE INDEX IF NOT EXISTS esign_webhook_events_envelope_idx
  ON public.esign_webhook_events (envelope_id, received_at DESC);

ALTER TABLE public.esign_envelopes
  ADD COLUMN IF NOT EXISTS adapter_id uuid REFERENCES public.esign_provider_adapters (id),
  ADD COLUMN IF NOT EXISTS scope_kind text NOT NULL DEFAULT 'global'
    CHECK (scope_kind IN ('global', 'party', 'project', 'document_type', 'role')),
  ADD COLUMN IF NOT EXISTS scope_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS party_ref text,
  ADD COLUMN IF NOT EXISTS project_ref text,
  ADD COLUMN IF NOT EXISTS document_type_code text,
  ADD COLUMN IF NOT EXISTS policy_role text,
  ADD COLUMN IF NOT EXISTS requirement text NOT NULL DEFAULT 'mandatory'
    CHECK (requirement IN ('mandatory', 'optional', 'conditional')),
  ADD COLUMN IF NOT EXISTS assurance_level integer NOT NULL DEFAULT 2 CHECK (assurance_level BETWEEN 0 AND 3),
  ADD COLUMN IF NOT EXISTS routing_mode text NOT NULL DEFAULT 'parallel'
    CHECK (routing_mode IN ('sequential', 'parallel')),
  ADD COLUMN IF NOT EXISTS quorum integer NOT NULL DEFAULT 1 CHECK (quorum BETWEEN 1 AND 20),
  ADD COLUMN IF NOT EXISTS document_sha256 text
    CHECK (document_sha256 IS NULL OR document_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS source_file_id uuid,
  ADD COLUMN IF NOT EXISTS policy_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS reminder_interval_hours integer NOT NULL DEFAULT 72
    CHECK (reminder_interval_hours BETWEEN 1 AND 720),
  ADD COLUMN IF NOT EXISTS max_reminders integer NOT NULL DEFAULT 3 CHECK (max_reminders BETWEEN 0 AND 20),
  ADD COLUMN IF NOT EXISTS reminder_count integer NOT NULL DEFAULT 0 CHECK (reminder_count >= 0),
  ADD COLUMN IF NOT EXISTS next_reminder_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_reminder_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES public.users (id),
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS supersedes_id uuid REFERENCES public.esign_envelopes (id),
  ADD COLUMN IF NOT EXISTS superseded_by_id uuid REFERENCES public.esign_envelopes (id),
  ADD COLUMN IF NOT EXISTS landing_status text NOT NULL DEFAULT 'none'
    CHECK (landing_status IN ('none', 'pending', 'landed', 'failed', 'not_applicable')),
  ADD COLUMN IF NOT EXISTS landed_file_id uuid,
  ADD COLUMN IF NOT EXISTS landed_sha256 text
    CHECK (landed_sha256 IS NULL OR landed_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS landed_at timestamptz,
  ADD COLUMN IF NOT EXISTS landing_error text,
  ADD COLUMN IF NOT EXISTS approval_level text,
  ADD COLUMN IF NOT EXISTS returned_at timestamptz,
  ADD COLUMN IF NOT EXISTS return_reason text,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz,
  ADD COLUMN IF NOT EXISTS resend_count integer NOT NULL DEFAULT 0 CHECK (resend_count >= 0),
  ADD COLUMN IF NOT EXISTS steering_decision_id uuid,
  ADD COLUMN IF NOT EXISTS steering_submission_id uuid,
  ADD COLUMN IF NOT EXISTS steering_decision_sha256 text
    CHECK (steering_decision_sha256 IS NULL OR steering_decision_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS steering_evidence_pack_sha256 text
    CHECK (steering_evidence_pack_sha256 IS NULL
           OR steering_evidence_pack_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS trust_event jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS pdf_crypto_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pdf_crypto_detail text
    CHECK (pdf_crypto_detail IS NULL OR char_length(pdf_crypto_detail) <= 500);
-- Steering binding is all-or-none and the signed fingerprint is the decision version's.
ALTER TABLE public.esign_envelopes DROP CONSTRAINT IF EXISTS esign_steering_binding_check;
ALTER TABLE public.esign_envelopes ADD CONSTRAINT esign_steering_binding_check CHECK (
  (steering_decision_id IS NULL AND steering_submission_id IS NULL
   AND steering_decision_sha256 IS NULL AND steering_evidence_pack_sha256 IS NULL)
  OR (steering_decision_id IS NOT NULL AND steering_submission_id IS NOT NULL
      AND steering_decision_sha256 IS NOT NULL
      AND steering_evidence_pack_sha256 IS NOT NULL
      AND document_sha256 = steering_decision_sha256));
CREATE UNIQUE INDEX IF NOT EXISTS esign_steering_live_uidx
  ON public.esign_envelopes (steering_decision_id)
  WHERE steering_decision_id IS NOT NULL
    AND status NOT IN ('voided', 'superseded', 'declined', 'expired');
-- Widen the status vocabulary: partially_signed (quorum pending) and superseded (replaced).
ALTER TABLE public.esign_envelopes DROP CONSTRAINT IF EXISTS esign_envelopes_status_check;
ALTER TABLE public.esign_envelopes ADD CONSTRAINT esign_envelopes_status_check
  CHECK (status IN ('draft', 'sent', 'delivered', 'partially_signed', 'completed',
                    'declined', 'voided', 'expired', 'superseded'));
CREATE INDEX IF NOT EXISTS esign_envelopes_due_idx
  ON public.esign_envelopes (expires_at) WHERE status IN ('sent', 'delivered', 'partially_signed');
CREATE INDEX IF NOT EXISTS esign_envelopes_reminder_idx
  ON public.esign_envelopes (next_reminder_at) WHERE status IN ('sent', 'delivered', 'partially_signed');
CREATE UNIQUE INDEX IF NOT EXISTS esign_envelopes_landed_file_uidx
  ON public.esign_envelopes (landed_file_id) WHERE landed_file_id IS NOT NULL;

-- Backfill signer rows for envelopes created before this migration (jsonb stays as the record).
INSERT INTO public.esign_signers (envelope_id, seq, name, email, role, status)
SELECT e.id, s.ord::integer,
       left(COALESCE(NULLIF(btrim(s.item->>'name'), ''), 'Signer'), 200),
       lower(btrim(s.item->>'email')),
       NULLIF(left(btrim(COALESCE(s.item->>'role', '')), 60), ''),
       CASE WHEN e.status = 'completed' THEN 'signed'
            WHEN e.status = 'declined' THEN 'declined'
            WHEN e.status IN ('voided', 'expired') THEN e.status
            WHEN e.status IN ('sent', 'delivered') THEN 'active'
            ELSE 'pending' END
FROM public.esign_envelopes e
CROSS JOIN LATERAL jsonb_array_elements(e.signers) WITH ORDINALITY AS s(item, ord)
WHERE s.item->>'email' ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
ON CONFLICT (envelope_id, seq) DO NOTHING;
UPDATE public.esign_envelopes e SET
  quorum = GREATEST(1, (SELECT count(*) FROM public.esign_signers s WHERE s.envelope_id = e.id)),
  policy_snapshot = jsonb_build_object('legacy', true, 'requirement', 'mandatory', 'assurance_level', 2)
WHERE e.policy_snapshot = '{}'::jsonb;

-- Guarded + RLS-closed like every external-integration table (4296 + 9178 pattern).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['esign_provider_adapters', 'esign_policy_rules', 'esign_signers',
      'esign_webhook_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO sham_definer, sham_identity_owner, '
      'sham_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, sham_app' ELSE 'sham_app' END);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Helpers: central notification, policy + adapter resolution, envelope JSON
-- ---------------------------------------------------------------------------
-- One notification path: the central notify() door (1097). Recipients are the creator and the
-- signer users we know; external signers are reached by the provider, never by a fake account.
CREATE OR REPLACE FUNCTION public.esign_notify(p_env public.esign_envelopes, p_event text,
  p_title text, p_body text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_recipients uuid[];
BEGIN
  SELECT ARRAY(SELECT DISTINCT u FROM (
    SELECT p_env.created_by AS u
    UNION SELECT s.user_id FROM public.esign_signers s
      WHERE s.envelope_id = p_env.id AND s.user_id IS NOT NULL
    UNION SELECT p_env.voided_by) x WHERE u IS NOT NULL) INTO v_recipients;
  IF v_recipients IS NOT NULL AND array_length(v_recipients, 1) > 0 THEN
    PERFORM public.notify(p_event, 'esign_envelope', p_env.id, v_recipients, p_title, p_body,
      '/integrations/esign/envelopes/' || p_env.id::text);
  END IF;
END $$;

-- Scope precedence for both policy and adapter: party > project > document_type > role > global.
-- Policy fields merge per field (a party rule may set only the deadline; the rest falls through).
CREATE OR REPLACE FUNCTION public.esign_resolve_policy(p_party text, p_project text,
  p_doc_type text, p_role text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.esign_policy_rules%ROWTYPE; v jsonb := jsonb_build_object(
  'enabled', true, 'requirement', 'mandatory', 'assurance_level', 2, 'routing_mode', 'parallel',
  'quorum', NULL, 'expiry_days', 14, 'reminder_interval_hours', 72, 'max_reminders', 3,
  'void_requires_second', false, 'approval_level', 'signing', 'auto_send', false,
  'escalate_after_reminders', NULL, 'auto_supersede_on_expiry', false, 'auto_resend_max', 0,
  'sources', '[]'::jsonb);
BEGIN
  FOR r IN
    SELECT * FROM public.esign_policy_rules
    WHERE (scope_kind = 'global')
       OR (scope_kind = 'role' AND p_role IS NOT NULL AND scope_id = p_role)
       OR (scope_kind = 'document_type' AND p_doc_type IS NOT NULL AND scope_id = p_doc_type)
       OR (scope_kind = 'project' AND p_project IS NOT NULL AND scope_id = p_project)
       OR (scope_kind = 'party' AND p_party IS NOT NULL AND scope_id = p_party)
    ORDER BY CASE scope_kind WHEN 'global' THEN 0 WHEN 'role' THEN 1 WHEN 'document_type' THEN 2
                             WHEN 'project' THEN 3 ELSE 4 END
  LOOP
    v := v || jsonb_strip_nulls(jsonb_build_object(
      'enabled', r.enabled, 'requirement', r.requirement, 'assurance_level', r.assurance_level,
      'routing_mode', r.routing_mode, 'quorum', r.quorum, 'expiry_days', r.expiry_days,
      'reminder_interval_hours', r.reminder_interval_hours, 'max_reminders', r.max_reminders,
      'void_requires_second', r.void_requires_second, 'approval_level', r.approval_level,
      'auto_send', r.auto_send, 'escalate_after_reminders', r.escalate_after_reminders,
      'auto_supersede_on_expiry', r.auto_supersede_on_expiry,
      'auto_resend_max', r.auto_resend_max));
    v := jsonb_set(v, '{sources}', (v->'sources') || to_jsonb(r.scope_kind ||
      CASE WHEN r.scope_id = '' THEN '' ELSE ':' || r.scope_id END));
  END LOOP;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.esign_resolve_adapter(p_party text, p_project text,
  p_doc_type text, p_role text) RETURNS public.esign_provider_adapters
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.* FROM public.esign_provider_adapters a
  WHERE (a.scope_kind = 'global')
     OR (a.scope_kind = 'role' AND p_role IS NOT NULL AND a.scope_id = p_role)
     OR (a.scope_kind = 'document_type' AND p_doc_type IS NOT NULL AND a.scope_id = p_doc_type)
     OR (a.scope_kind = 'project' AND p_project IS NOT NULL AND a.scope_id = p_project)
     OR (a.scope_kind = 'party' AND p_party IS NOT NULL AND a.scope_id = p_party)
  ORDER BY CASE a.scope_kind WHEN 'party' THEN 0 WHEN 'project' THEN 1 WHEN 'document_type' THEN 2
                             WHEN 'role' THEN 3 ELSE 4 END
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.esign_signer_json(p public.esign_signers) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'seq', p.seq, 'name', p.name, 'email', p.email,
    'role', p.role, 'user_id', p.user_id, 'status', p.status,
    'provider_signer_id', p.provider_signer_id, 'signed_at', p.signed_at,
    'declined_at', p.declined_at, 'decline_reason', p.decline_reason,
    'reminder_count', p.reminder_count)
$$;

CREATE OR REPLACE FUNCTION public.esign_envelope_json(p public.esign_envelopes) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_signed integer; v_total integer;
BEGIN
  SELECT count(*) FILTER (WHERE status = 'signed'), count(*) INTO v_signed, v_total
  FROM public.esign_signers WHERE envelope_id = p.id;
  RETURN jsonb_build_object('id', p.id, 'provider', p.provider, 'external_id', p.external_id,
    'subject', p.subject, 'document_ref', p.document_ref, 'record_register', p.record_register,
    'record_id', p.record_id, 'status', p.status,
    'signers', COALESCE((SELECT jsonb_agg(public.esign_signer_json(s) ORDER BY s.seq)
      FROM public.esign_signers s WHERE s.envelope_id = p.id), p.signers),
    'signed_count', v_signed, 'signer_count', v_total, 'quorum', p.quorum,
    'routing_mode', p.routing_mode, 'requirement', p.requirement,
    'assurance_level', p.assurance_level,
    'scope_kind', p.scope_kind, 'scope_id', p.scope_id, 'party_ref', p.party_ref,
    'project_ref', p.project_ref, 'document_type_code', p.document_type_code,
    'policy_role', p.policy_role, 'adapter_id', p.adapter_id,
    'document_sha256', p.document_sha256, 'source_file_id', p.source_file_id,
    'policy_snapshot', p.policy_snapshot,
    'sent_at', p.sent_at, 'expires_at', p.expires_at) || jsonb_build_object(
    'reminder_interval_hours', p.reminder_interval_hours, 'max_reminders', p.max_reminders,
    'reminder_count', p.reminder_count, 'next_reminder_at', p.next_reminder_at,
    'last_reminder_at', p.last_reminder_at, 'completed_at', p.completed_at,
    'certificate_ref', p.certificate_ref, 'signed_document_ref', p.signed_document_ref,
    'landing_status', p.landing_status, 'landed_file_id', p.landed_file_id,
    'landed_sha256', p.landed_sha256,
    'landed_at', p.landed_at, 'landing_error', p.landing_error,
    'voided_at', p.voided_at, 'voided_by', p.voided_by, 'void_reason', p.void_reason,
    'supersedes_id', p.supersedes_id, 'superseded_by_id', p.superseded_by_id,
    'approval_level', p.approval_level, 'returned_at', p.returned_at,
    'return_reason', p.return_reason, 'escalated_at', p.escalated_at,
    'resend_count', p.resend_count,
    'steering_decision_id', p.steering_decision_id,
    'steering_submission_id', p.steering_submission_id,
    'steering_decision_sha256', p.steering_decision_sha256,
    'steering_evidence_pack_sha256', p.steering_evidence_pack_sha256,
    'trust_event', p.trust_event,
    'pdf_crypto_verified', p.pdf_crypto_verified,
    'pdf_crypto_detail', p.pdf_crypto_detail,
    'fingerprint_match', (p.document_sha256 IS NOT NULL
      AND (p.steering_decision_id IS NULL
           OR p.document_sha256 = p.steering_decision_sha256)),
    'digitally_signed', (p.status = 'completed' AND v_signed >= p.quorum
      AND p.assurance_level >= 2 AND p.document_sha256 IS NOT NULL
      AND (p.steering_decision_id IS NULL
           OR p.document_sha256 = p.steering_decision_sha256)
      AND p.landing_status IN ('landed', 'not_applicable')
      AND (p.assurance_level < 3 OR p.pdf_crypto_verified)),
    'approval_owner', CASE WHEN p.steering_decision_id IS NOT NULL
      THEN 'steering_committee_register' ELSE 'approval_engine' END,
    'last_error', p.last_error, 'created_by', p.created_by,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version);
END $$;

-- ---------------------------------------------------------------------------
-- 3. Create (policy + adapter resolved and frozen), list, get, mark sent
-- ---------------------------------------------------------------------------
-- One writer into the unified trust evidence log for envelope lifecycle
-- events. Definer-only: the app role has no write grant on the log, so this
-- evidence cannot be forged from the API. No-op before the trust core exists
-- (partial installs that apply this file without 12312).
CREATE OR REPLACE FUNCTION public.esign_trust_evidence(
  p_row public.esign_envelopes, p_event text, p_doc_kind text, p_doc_ref uuid,
  p_hash text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regclass('public.trust_evidence_log') IS NULL THEN RETURN; END IF;
  INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, actor_id,
    subject_kind, subject_ref, source_sha256, copy_sha256, payload)
  VALUES (p_event, p_doc_kind, p_doc_ref, public.app_actor(),
    CASE WHEN p_row.steering_decision_id IS NULL THEN NULL ELSE 'steering_decision' END,
    p_row.steering_decision_id, p_hash, p_row.landed_sha256,
    jsonb_build_object('envelope_id', p_row.id, 'provider', p_row.provider,
      'assurance', p_row.assurance_level, 'requirement', p_row.requirement,
      'status', p_row.status, 'document_sha256', p_row.document_sha256,
      'landed_file_id', p_row.landed_file_id,
      'record_register', p_row.record_register, 'record_id', p_row.record_id,
      'external_id', p_row.external_id));
END $$;
DO $$
DECLARE r text;
BEGIN
  REVOKE ALL ON FUNCTION public.esign_trust_evidence(public.esign_envelopes, text, text, uuid, text)
    FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['sham_app', 'sham_app', 'sham_app_admin', 'sham_app_readonly'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.esign_trust_evidence(public.esign_envelopes, text, text, uuid, text) FROM %I', r);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.esign_create_internal(p_json jsonb, p_reason text,
  p_supersedes uuid DEFAULT NULL) RETURNS public.esign_envelopes
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  row public.esign_envelopes%ROWTYPE;
  v_party text := NULLIF(btrim(COALESCE(p_json->>'party_ref', '')), '');
  v_project text := NULLIF(btrim(COALESCE(p_json->>'project_ref', '')), '');
  v_doc_type text := NULLIF(btrim(COALESCE(p_json->>'document_type_code', '')), '');
  v_role text := NULLIF(btrim(COALESCE(p_json->>'policy_role', '')), '');
  v_policy jsonb; v_trust jsonb; v_adapter public.esign_provider_adapters%ROWTYPE;
  v_signers jsonb := COALESCE(p_json->'signers', '[]'::jsonb);
  v_count integer; v_quorum integer; v_assurance integer; v_requirement text;
  v_routing text; v_expiry_days integer; v_item jsonb; v_seq integer := 0;
  v_ref text := btrim(COALESCE(p_json->>'document_ref', ''));
  v_steering_decision uuid := NULLIF(p_json->>'steering_decision_id', '')::uuid;
  v_steering_submission uuid := NULLIF(p_json->>'steering_submission_id', '')::uuid;
  v_steering_dsha text := NULLIF(lower(btrim(COALESCE(
    p_json->>'steering_decision_sha256', ''))), '');
  v_steering_pack text := NULLIF(lower(btrim(COALESCE(
    p_json->>'steering_evidence_pack_sha256', ''))), '');
  v_doc_sha text := NULLIF(lower(btrim(COALESCE(p_json->>'document_sha256', ''))), '');
  v_existing public.esign_envelopes%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('esign');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(v_signers) <> 'array' OR jsonb_array_length(v_signers) NOT BETWEEN 1 AND 20 THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'An envelope needs 1 to 20 signers.'));
  END IF;
  v_count := jsonb_array_length(v_signers);
  IF (SELECT count(DISTINCT lower(btrim(s->>'email'))) FROM jsonb_array_elements(v_signers) s) <> v_count THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'Signer emails must be unique inside one envelope.'));
  END IF;
  IF v_steering_decision IS NOT NULL OR v_steering_submission IS NOT NULL
     OR v_steering_dsha IS NOT NULL OR v_steering_pack IS NOT NULL THEN
    IF v_steering_decision IS NULL OR v_steering_submission IS NULL
       OR v_steering_dsha IS NULL OR v_steering_pack IS NULL
       OR v_doc_sha IS DISTINCT FROM v_steering_dsha
       OR NOT (v_ref ~ '^slot:[0-9a-f-]{36}$'
               OR v_ref = 'record:steering_decisions:' || v_steering_decision::text) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'A steering envelope binds one decision version: decision, submission, '
          || 'decision and evidence-pack fingerprints, document_sha256 equal to the '
          || 'decision fingerprint, and a slot: or record:steering_decisions: reference.'));
    END IF;
    -- Repeat create for the same frozen decision version returns the live envelope
    -- (idempotent raise); the same decision under a different fingerprint is a
    -- tampered/new version and must supersede, never silently rebind.
    SELECT * INTO v_existing FROM public.esign_envelopes
    WHERE steering_decision_id = v_steering_decision
      AND status NOT IN ('voided', 'superseded', 'declined', 'expired')
      AND (p_supersedes IS NULL OR id <> p_supersedes)
    FOR UPDATE;
    IF FOUND THEN
      IF v_existing.steering_decision_sha256 = v_steering_dsha THEN
        RETURN v_existing;
      END IF;
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'A live envelope already binds this steering decision under a '
          || 'different fingerprint; supersede it for a new decision version.'));
    END IF;
  END IF;
  v_policy := public.esign_resolve_policy(v_party, v_project, v_doc_type, v_role);
  -- Central trust policy floor (12312): the same scope keys resolve the trust
  -- policy; an envelope never runs below a mandatory/conditional trust floor,
  -- and a mandatory trust policy with trust not activated fails closed here
  -- instead of producing evidence the gate would refuse.
  IF to_regprocedure('public.trust_resolve_policy(jsonb)') IS NOT NULL THEN
    v_trust := public.trust_resolve_policy(jsonb_build_object(
      'entity_key', v_party, 'project_key', v_project,
      'doc_type_code', v_doc_type, 'role_code', v_role));
    IF COALESCE(v_trust->>'requirement', 'optional') IN ('mandatory', 'conditional') THEN
      IF NOT public.trust_enabled() THEN
        PERFORM public.wf_err('conflict', jsonb_build_object('detail',
          'A trust policy requires sign-off for this scope but trust is not activated.'));
      END IF;
      IF COALESCE((v_trust->>'assurance')::integer, 1)
         > COALESCE((v_policy->>'assurance_level')::integer, 2) THEN
        v_policy := v_policy || jsonb_build_object('assurance_level',
          (v_trust->>'assurance')::integer);
      END IF;
      IF v_trust->>'requirement' = 'mandatory' THEN
        v_policy := v_policy || jsonb_build_object('requirement', 'mandatory');
      END IF;
    END IF;
    v_policy := v_policy || jsonb_build_object('trust_policy', v_trust);
  END IF;
  IF COALESCE((v_policy->>'enabled')::boolean, true) = false THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'E-signing is disabled for this scope by policy.'));
  END IF;
  v_requirement := COALESCE(NULLIF(p_json->>'requirement', ''), v_policy->>'requirement');
  IF (v_policy->>'requirement') = 'mandatory' AND v_requirement <> 'mandatory' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'A mandatory signing requirement cannot be lowered for this envelope.'));
  END IF;
  v_assurance := COALESCE(NULLIF(p_json->>'assurance_level', '')::integer,
                          (v_policy->>'assurance_level')::integer, 2);
  IF v_assurance < COALESCE((v_policy->>'assurance_level')::integer, 2) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'The assurance level cannot be lowered below the policy floor.'));
  END IF;
  -- Legacy free-text refs stay readable (FT-39) and land as not_applicable; slot:/record:
  -- refs are the ones that land a signed version / bind to a register record.
  v_routing := COALESCE(NULLIF(p_json->>'routing_mode', ''), v_policy->>'routing_mode', 'parallel');
  v_quorum := COALESCE(NULLIF(p_json->>'quorum', '')::integer,
                       NULLIF(v_policy->>'quorum', '')::integer, v_count);
  IF v_quorum NOT BETWEEN 1 AND v_count THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'Quorum must be between 1 and the signer count.'));
  END IF;
  IF v_routing = 'sequential' AND v_quorum <> v_count THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'Sequential routing signs in order, so quorum must equal the signer count.'));
  END IF;
  v_expiry_days := COALESCE(NULLIF(p_json->>'expiry_days', '')::integer,
                            (v_policy->>'expiry_days')::integer, 14);
  IF v_expiry_days NOT BETWEEN 1 AND 365 THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'Expiry must be between 1 and 365 days.'));
  END IF;
  v_adapter := public.esign_resolve_adapter(v_party, v_project, v_doc_type, v_role);
  IF v_adapter.id IS NOT NULL AND NOT v_adapter.enabled THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'The e-sign provider adapter for this scope is disabled; new envelopes are blocked.'));
  END IF;
  INSERT INTO public.esign_envelopes (provider, subject, document_ref, record_register, record_id,
      signers, created_by, adapter_id, scope_kind, scope_id, party_ref, project_ref,
      document_type_code, policy_role, requirement, assurance_level, routing_mode, quorum,
      document_sha256, source_file_id, policy_snapshot, expires_at, reminder_interval_hours,
      max_reminders, supersedes_id, approval_level, steering_decision_id,
      steering_submission_id, steering_decision_sha256,
      steering_evidence_pack_sha256, trust_event)
  VALUES (COALESCE(v_adapter.provider, NULLIF(btrim(p_json->>'provider'), ''), 'generic'),
      btrim(p_json->>'subject'), v_ref,
      NULLIF(btrim(COALESCE(p_json->>'record_register', '')), ''),
      NULLIF(p_json->>'record_id', '')::uuid, v_signers, public.app_actor(),
      v_adapter.id,
      CASE WHEN v_party IS NOT NULL THEN 'party' WHEN v_project IS NOT NULL THEN 'project'
           WHEN v_doc_type IS NOT NULL THEN 'document_type' WHEN v_role IS NOT NULL THEN 'role'
           ELSE 'global' END,
      COALESCE(v_party, v_project, v_doc_type, v_role, ''),
      v_party, v_project, v_doc_type, v_role, v_requirement, v_assurance, v_routing, v_quorum,
      NULLIF(lower(btrim(COALESCE(p_json->>'document_sha256', ''))), ''),
      NULLIF(p_json->>'source_file_id', '')::uuid,
      v_policy || jsonb_build_object('resolved_at', now(), 'expiry_days', v_expiry_days,
        'adapter_scope', CASE WHEN v_adapter.id IS NULL THEN 'global_setting'
                              ELSE v_adapter.scope_kind END),
      NULL,  -- expires_at is set at send time, so a draft never silently lapses
      COALESCE(NULLIF(p_json->>'reminder_interval_hours', '')::integer,
               (v_policy->>'reminder_interval_hours')::integer, 72),
      COALESCE(NULLIF(p_json->>'max_reminders', '')::integer,
               (v_policy->>'max_reminders')::integer, 3),
      p_supersedes,
      COALESCE(NULLIF(btrim(p_json->>'approval_level'), ''), v_policy->>'approval_level'),
      v_steering_decision, v_steering_submission, v_steering_dsha, v_steering_pack,
      CASE WHEN v_steering_decision IS NULL THEN '{}'::jsonb ELSE jsonb_build_object(
        'event_type', 'steering.decision.esign_raised',
        'steering_decision_id', v_steering_decision,
        'steering_submission_id', v_steering_submission,
        'decision_sha256', v_steering_dsha, 'evidence_pack_sha256', v_steering_pack,
        'document_sha256', v_doc_sha,
        'approval_owner', 'steering_committee_register', 'approval_effect', 'none')
      END)
  RETURNING * INTO row;
  -- Deadline length travels in the snapshot until send; keep the chosen days on the row via snapshot.
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_signers) LOOP
    v_seq := v_seq + 1;
    INSERT INTO public.esign_signers (envelope_id, seq, name, email, role, user_id)
    VALUES (row.id, v_seq, btrim(v_item->>'name'), lower(btrim(v_item->>'email')),
            NULLIF(btrim(COALESCE(v_item->>'role', '')), ''),
            NULLIF(v_item->>'user_id', '')::uuid);
  END LOOP;
  PERFORM public.ext_audit('esign_envelope_create', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('subject', row.subject, 'provider', row.provider,
      'routing_mode', row.routing_mode, 'quorum', row.quorum, 'signers', v_count,
      'requirement', row.requirement, 'assurance_level', row.assurance_level,
      'supersedes_id', p_supersedes), btrim(p_reason));
  RETURN row;
END $$;

CREATE OR REPLACE FUNCTION public.esign_create(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.esign_envelope_json(public.esign_create_internal(p_json, p_reason, NULL));
END $$;

CREATE OR REPLACE FUNCTION public.esign_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.esign_envelope_json(e) ORDER BY e.created_at DESC)
    FROM (SELECT * FROM public.esign_envelopes ORDER BY created_at DESC LIMIT 200) e), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.esign_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE;
BEGIN
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.ext_require_read();
  ELSIF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    RAISE EXCEPTION 'permission denied: envelope reads need a person or the esign_sweep job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.esign_envelope_json(row);
END $$;

-- Server-only: records the provider send result; activates the first signer (sequential) or all
-- signers (parallel), starts the deadline and the reminder clock.
CREATE OR REPLACE FUNCTION public.esign_mark_sent(p_id uuid, p_external_id text, p_error text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE; v_days integer;
BEGIN
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.ext_require_write();
  ELSIF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    RAISE EXCEPTION 'permission denied: send results need a person or the esign_sweep job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.status <> 'draft' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a draft envelope can be sent.'));
  END IF;
  IF p_error IS NULL AND row.external_id IS NOT NULL
     AND NULLIF(btrim(COALESCE(p_external_id, '')), '') IS DISTINCT FROM row.external_id THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'This envelope already has a provider envelope; a second send is refused.'));
  END IF;
  IF p_error IS NULL THEN
    PERFORM public.ext_require_enabled('esign');
    IF row.adapter_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.esign_provider_adapters a WHERE a.id = row.adapter_id AND a.enabled) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object(
        'detail', 'The e-sign provider adapter for this envelope is disabled; sending is blocked.'));
    END IF;
  END IF;
  v_days := COALESCE(NULLIF(row.policy_snapshot->>'expiry_days', '')::integer, 14);
  UPDATE public.esign_envelopes SET
    status = CASE WHEN p_error IS NULL THEN 'sent' ELSE 'draft' END,
    external_id = COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''), external_id),
    last_error = p_error, version = version + 1, updated_at = now(),
    sent_at = CASE WHEN p_error IS NULL THEN now() ELSE sent_at END,
    expires_at = CASE WHEN p_error IS NULL THEN now() + make_interval(days => v_days) ELSE expires_at END,
    next_reminder_at = CASE WHEN p_error IS NULL AND max_reminders > 0
      THEN now() + make_interval(hours => reminder_interval_hours) ELSE next_reminder_at END
    WHERE id = p_id RETURNING * INTO row;
  IF p_error IS NULL THEN
    UPDATE public.esign_signers SET status = 'active', updated_at = now()
    WHERE envelope_id = p_id AND status = 'pending'
      AND (row.routing_mode = 'parallel' OR seq = 1);
    PERFORM public.esign_notify(row, 'esign_sent', 'E-signature envelope sent',
      row.subject || ' was sent for signing.');
  END IF;
  PERFORM public.ext_audit('esign_envelope_send', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'external_id', row.external_id, 'error', p_error,
      'expires_at', row.expires_at), 'E-signature provider send.');
  RETURN public.esign_envelope_json(row);
END $$;

-- ---------------------------------------------------------------------------
-- 4. Landing the signed copy exactly once as a new slot file version
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.esign_land_internal(p_env public.esign_envelopes,
  p_file jsonb) RETURNS public.esign_envelopes
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  row public.esign_envelopes%ROWTYPE := p_env;
  v_slot uuid; v_group uuid; v_prev uuid; v_version integer; v_file uuid; v_uploader uuid;
BEGIN
  PERFORM public.arc19_caller_check('esign_land_internal');
  IF row.landed_file_id IS NOT NULL THEN RETURN row; END IF;  -- landed once, never twice
  IF row.document_ref !~ '^slot:[0-9a-f-]{36}$' THEN
    UPDATE public.esign_envelopes SET landing_status = 'not_applicable',
      pdf_crypto_verified = COALESCE((p_file->>'pdf_crypto_verified')::boolean,
                                     pdf_crypto_verified),
      pdf_crypto_detail = COALESCE(NULLIF(left(btrim(COALESCE(
        p_file->>'pdf_crypto_detail', '')), 500), ''), pdf_crypto_detail),
      trust_event = CASE WHEN steering_decision_id IS NULL THEN trust_event
        ELSE trust_event || jsonb_build_object('landing_status', 'not_applicable',
          'pdf_crypto_verified', COALESCE((p_file->>'pdf_crypto_verified')::boolean,
                                          pdf_crypto_verified)) END,
      updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    PERFORM public.esign_trust_evidence(row, 'signed',
      CASE WHEN row.source_file_id IS NULL THEN NULL ELSE 'file' END,
      row.source_file_id,
      COALESCE(row.document_sha256, row.steering_decision_sha256));
    RETURN row;
  END IF;
  v_slot := substring(row.document_ref FROM 6)::uuid;
  IF p_file IS NULL OR NULLIF(btrim(COALESCE(p_file->>'storage_key', '')), '') IS NULL
     OR NULLIF(btrim(COALESCE(p_file->>'sha256', '')), '') IS NULL THEN
    UPDATE public.esign_envelopes SET landing_status = 'pending', updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    RETURN row;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_slots WHERE id = v_slot) THEN
    UPDATE public.esign_envelopes SET landing_status = 'failed',
      landing_error = 'document slot not found', updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    RETURN row;
  END IF;
  v_uploader := COALESCE(row.created_by,
    (SELECT user_id FROM public.esign_signers
     WHERE envelope_id = row.id AND user_id IS NOT NULL ORDER BY seq LIMIT 1));
  IF v_uploader IS NULL THEN
    UPDATE public.esign_envelopes SET landing_status = 'failed',
      landing_error = 'no known user to own the landed version', updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    RETURN row;
  END IF;
  SELECT f.file_group_id, f.id INTO v_group, v_prev FROM public.document_files f
  WHERE f.slot_id = v_slot AND f.is_current
    AND (row.source_file_id IS NULL OR f.id = row.source_file_id
         OR f.file_group_id = (SELECT file_group_id FROM public.document_files
                               WHERE id = row.source_file_id))
  ORDER BY f.version DESC LIMIT 1;
  IF v_group IS NULL THEN
    v_group := gen_random_uuid(); v_version := 1;
  ELSE
    v_version := (SELECT COALESCE(max(version), 0) + 1 FROM public.document_files
                  WHERE file_group_id = v_group);
  END IF;
  INSERT INTO public.document_files (slot_id, file_group_id, version, is_current, original_name,
      stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by, ext)
  VALUES (v_slot, v_group, v_version, true,
      left(COALESCE(NULLIF(btrim(p_file->>'original_name'), ''), 'signed.pdf'), 255),
      left(COALESCE(NULLIF(btrim(p_file->>'stored_name'), ''),
                    NULLIF(btrim(p_file->>'original_name'), ''), 'signed.pdf'), 255),
      btrim(p_file->>'storage_key'),
      COALESCE(NULLIF(btrim(p_file->>'mime_type'), ''), 'application/pdf'),
      GREATEST(COALESCE(NULLIF(p_file->>'size_bytes', '')::bigint, 1), 1),
      lower(btrim(p_file->>'sha256')), v_uploader,
      COALESCE(NULLIF(lower(btrim(p_file->>'ext')), ''), 'pdf'))
  RETURNING id INTO v_file;
  IF v_prev IS NOT NULL THEN
    UPDATE public.document_files SET is_current = false, superseded_by = v_file WHERE id = v_prev;
  END IF;
  UPDATE public.document_slots SET status = 'uploaded'::public."DocStatus", updated_at = now()
  WHERE id = v_slot AND status::text NOT IN ('approved', 'in_review', 'not_required');
  UPDATE public.esign_envelopes SET landing_status = 'landed', landed_file_id = v_file,
    landed_sha256 = lower(btrim(p_file->>'sha256')),
    landed_at = now(), landing_error = NULL,
    pdf_crypto_verified = COALESCE((p_file->>'pdf_crypto_verified')::boolean,
                                   pdf_crypto_verified),
    pdf_crypto_detail = COALESCE(NULLIF(left(btrim(COALESCE(
      p_file->>'pdf_crypto_detail', '')), 500), ''), pdf_crypto_detail),
    trust_event = CASE WHEN steering_decision_id IS NULL THEN trust_event
      ELSE trust_event || jsonb_build_object('landing_status', 'landed',
        'landed_file_id', v_file,
        'signed_copy_sha256', lower(btrim(p_file->>'sha256')),
        'pdf_crypto_verified', COALESCE((p_file->>'pdf_crypto_verified')::boolean,
                                        pdf_crypto_verified)) END,
    updated_at = now()
  WHERE id = row.id RETURNING * INTO row;
  PERFORM public.esign_trust_evidence(row, 'signed', 'file', v_file,
    lower(btrim(p_file->>'sha256')));
  PERFORM public.ext_audit('esign_signed_landed', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('slot_id', v_slot, 'file_id', v_file, 'file_group_id', v_group,
      'version', v_version, 'sha256', lower(btrim(p_file->>'sha256'))),
    'Signed copy landed as a new document version.');
  PERFORM public.esign_notify(row, 'esign_landed', 'Signed copy landed',
    row.subject || ' signed copy is now a document version.');
  RETURN row;
END $$;

-- Server-only door the API calls after downloading the signed copy from the provider.
CREATE OR REPLACE FUNCTION public.esign_land(p_id uuid, p_file jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_callback'
     AND public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'permission denied: landing runs as the signed esign job or a signed-in writer'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.app_actor() IS NOT NULL THEN PERFORM public.ext_require_write(); END IF;
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.status <> 'completed' THEN
    PERFORM public.wf_err('conflict',
      jsonb_build_object('detail', 'Only a completed envelope lands a signed copy.'));
  END IF;
  row := public.esign_land_internal(row, p_file);
  RETURN public.esign_envelope_json(row);
END $$;

-- ---------------------------------------------------------------------------
-- 5. Provider callback: signed in the API, idempotent and forward-only here
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.esign_callback(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  row public.esign_envelopes%ROWTYPE;
  v_status text := lower(btrim(COALESCE(p_json->>'status', p_json->>'event_type', '')));
  v_provider text := COALESCE(NULLIF(btrim(p_json->>'_provider'), ''), 'generic');
  v_key text := NULLIF(btrim(COALESCE(p_json->>'_idempotency_key',
                                      p_json->>'event_id', p_json->>'idempotency_key', '')), '');
  v_hash text := NULLIF(lower(btrim(COALESCE(p_json->>'_payload_hash', ''))), '');
  v_event public.esign_webhook_events%ROWTYPE;
  v_signer public.esign_signers%ROWTYPE;
  v_signed integer; v_pending integer; v_detail text;
BEGIN
  PERFORM public.arc19_caller_check('esign_callback');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed esign_callback job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- No ext_require_enabled here on purpose: disabling a provider blocks new work, it never
  -- invalidates or freezes an envelope that already exists (item 10).
  IF v_status NOT IN ('sent', 'delivered', 'partially_signed', 'signer_signed', 'signed',
                      'completed', 'signer_declined', 'declined', 'voided', 'expired') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown envelope status.'));
  END IF;
  IF v_key IS NULL OR v_hash IS NULL OR v_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'A signed callback needs an idempotency key and payload hash.'));
  END IF;
  SELECT * INTO row FROM public.esign_envelopes
  WHERE external_id = btrim(p_json->>'external_id') FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  -- Idempotency: same key + same signed bytes = duplicate, return unchanged. Same key with
  -- different bytes is a forgery/replay attempt and is refused.
  SELECT * INTO v_event FROM public.esign_webhook_events
  WHERE provider = v_provider AND idempotency_key = v_key;
  IF FOUND THEN
    IF v_event.payload_hash <> v_hash THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'Idempotency key reused with a different payload.'));
    END IF;
    RETURN public.esign_envelope_json(row) || jsonb_build_object('duplicate', true,
      'event_outcome', v_event.outcome);
  END IF;
  -- Late or closed: voided/superseded/declined/expired never move again; a completed envelope
  -- only accepts the same completion again (landing stays once). Past-deadline arrivals expire
  -- the envelope and are rejected.
  IF row.status IN ('voided', 'superseded', 'declined', 'expired') THEN
    INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
        external_id, event_type, outcome, detail)
    VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
            'envelope already ' || row.status);
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'The envelope is already ' || row.status || '; late callbacks are rejected.'));
  END IF;
  IF row.status IN ('sent', 'delivered', 'partially_signed')
     AND row.expires_at IS NOT NULL AND row.expires_at < now()
     AND v_status <> 'expired' THEN
    UPDATE public.esign_signers SET status = 'expired', updated_at = now()
    WHERE envelope_id = row.id AND status IN ('pending', 'active');
    UPDATE public.esign_envelopes SET status = 'expired', next_reminder_at = NULL,
      returned_at = now(), return_reason = 'deadline passed',
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
    INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
        external_id, event_type, outcome, detail)
    VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
            'past deadline; envelope expired');
    PERFORM public.ext_audit('esign_envelope_expired', 'esign_envelope', row.id::text, NULL,
      jsonb_build_object('status', 'expired'), 'Deadline passed before the provider callback.');
    PERFORM public.esign_notify(row, 'esign_expired', 'E-signature envelope expired',
      row.subject || ' expired before signing completed.');
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'The envelope deadline has passed; the late callback is rejected.'));
  END IF;
  IF row.status = 'completed' AND v_status NOT IN ('completed', 'signed') THEN
    INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
        external_id, event_type, outcome, detail)
    VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
            'envelope already completed');
    PERFORM public.wf_err('conflict',
      jsonb_build_object('detail', 'The envelope is already completed.'));
  END IF;
  IF row.status = 'draft' THEN
    PERFORM public.wf_err('conflict',
      jsonb_build_object('detail', 'A draft envelope has not been sent to the provider.'));
  END IF;
  -- Tamper negative: a callback echoing a different document fingerprint than the
  -- frozen one is refused and recorded; it never completes another version.
  IF NULLIF(lower(btrim(COALESCE(p_json->>'document_sha256', ''))), '') IS NOT NULL
     AND lower(btrim(p_json->>'document_sha256')) IS DISTINCT FROM row.document_sha256 THEN
    INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
        external_id, event_type, outcome, detail)
    VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
            'document fingerprint mismatch');
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Callback document fingerprint does not match the frozen envelope fingerprint.'));
  END IF;

  -- Signer-level events.
  IF v_status IN ('signer_signed', 'signer_declined') THEN
    SELECT * INTO v_signer FROM public.esign_signers
    WHERE envelope_id = row.id
      AND (lower(email) = lower(btrim(COALESCE(p_json->>'signer_email', '')))
           OR (NULLIF(btrim(COALESCE(p_json->>'provider_signer_id', '')), '') IS NOT NULL
               AND provider_signer_id = btrim(p_json->>'provider_signer_id')))
    FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
          external_id, event_type, outcome, detail)
      VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
              'unknown signer');
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', 'The callback names a signer who is not on this envelope.'));
    END IF;
    IF v_signer.status = 'signed' AND v_status = 'signer_signed' THEN
      INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
          external_id, event_type, outcome, detail)
      VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'processed',
              'signer already signed');
      RETURN public.esign_envelope_json(row) || jsonb_build_object('duplicate', true);
    END IF;
    IF v_signer.status <> 'active' THEN
      INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
          external_id, event_type, outcome, detail)
      VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
              'signer not active: ' || v_signer.status);
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'This signer is not the active signer (sequential order or already closed).'));
    END IF;
    IF v_status = 'signer_signed' THEN
      UPDATE public.esign_signers SET status = 'signed', signed_at = now(), updated_at = now(),
        provider_signer_id = COALESCE(NULLIF(btrim(COALESCE(p_json->>'provider_signer_id', '')), ''),
                                      provider_signer_id)
      WHERE id = v_signer.id;
      -- Sequential: hand over to the next signer.
      IF row.routing_mode = 'sequential' THEN
        UPDATE public.esign_signers SET status = 'active', updated_at = now()
        WHERE envelope_id = row.id AND status = 'pending'
          AND seq = (SELECT min(seq) FROM public.esign_signers
                     WHERE envelope_id = row.id AND status = 'pending');
      END IF;
    ELSE
      UPDATE public.esign_signers SET status = 'declined', declined_at = now(), updated_at = now(),
        decline_reason = NULLIF(left(btrim(COALESCE(p_json->>'decline_reason', '')), 1000), '')
      WHERE id = v_signer.id;
    END IF;
  END IF;

  SELECT count(*) FILTER (WHERE status = 'signed'),
         count(*) FILTER (WHERE status IN ('pending', 'active'))
  INTO v_signed, v_pending FROM public.esign_signers WHERE envelope_id = row.id;

  -- Envelope-level outcome: quorum decides completion; decline closes only when quorum is
  -- unreachable (or the chain is sequential); provider void/expire are honoured forward-only.
  IF v_status IN ('voided', 'expired') THEN
    UPDATE public.esign_signers SET status = v_status, updated_at = now()
    WHERE envelope_id = row.id AND status IN ('pending', 'active');
    UPDATE public.esign_envelopes SET status = v_status, next_reminder_at = NULL,
      voided_at = CASE WHEN v_status = 'voided' THEN now() ELSE voided_at END,
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
  ELSIF v_status = 'signer_declined' OR v_status = 'declined' THEN
    IF v_status = 'declined' THEN
      UPDATE public.esign_signers SET status = 'declined', declined_at = now(), updated_at = now()
      WHERE envelope_id = row.id AND status IN ('pending', 'active');
      v_pending := 0;
    END IF;
    IF row.routing_mode = 'sequential' OR v_signed + v_pending < row.quorum THEN
      UPDATE public.esign_envelopes SET status = 'declined', next_reminder_at = NULL,
        returned_at = now(), return_reason = 'declined by signer',
        version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
      PERFORM public.esign_notify(row, 'esign_declined', 'E-signature declined',
        row.subject || ' was declined.');
    ELSE
      UPDATE public.esign_envelopes SET status = 'partially_signed',
        version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
    END IF;
  ELSIF v_signed >= row.quorum OR v_status IN ('completed', 'signed') THEN
    IF v_status IN ('completed', 'signed') AND v_signed < row.quorum THEN
      -- Provider says complete but our signer ledger disagrees: fail closed, do not complete.
      INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
          external_id, event_type, outcome, detail)
      VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'rejected',
              'quorum not met: ' || v_signed || '/' || row.quorum);
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'Provider completion refused: signer quorum is not met.'));
    END IF;
    UPDATE public.esign_signers SET status = 'not_required', updated_at = now()
    WHERE envelope_id = row.id AND status IN ('pending', 'active');
    UPDATE public.esign_envelopes SET status = 'completed', completed_at = now(),
      next_reminder_at = NULL,
      certificate_ref = COALESCE(NULLIF(btrim(COALESCE(p_json->>'certificate_ref', '')), ''),
                                 certificate_ref),
      signed_document_ref = COALESCE(NULLIF(btrim(COALESCE(p_json->>'signed_document_ref', '')), ''),
                                     signed_document_ref),
      last_error = NULL, version = version + 1, updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    row := public.esign_land_internal(row,
      CASE WHEN jsonb_typeof(p_json->'signed_document') = 'object'
           THEN p_json->'signed_document' ELSE NULL END);
    IF row.steering_decision_id IS NOT NULL THEN
      UPDATE public.esign_envelopes SET trust_event = jsonb_build_object(
          'event_type', 'steering.decision.esign_completed',
          'envelope_id', row.id, 'steering_decision_id', row.steering_decision_id,
          'steering_submission_id', row.steering_submission_id,
          'decision_sha256', row.steering_decision_sha256,
          'evidence_pack_sha256', row.steering_evidence_pack_sha256,
          'document_sha256', row.document_sha256,
          'assurance_level', row.assurance_level, 'signed_count', v_signed,
          'quorum', row.quorum, 'landing_status', row.landing_status,
          'landed_file_id', row.landed_file_id,
          'certificate_ref', row.certificate_ref,
          'pdf_crypto_verified', row.pdf_crypto_verified,
          'approval_owner', 'steering_committee_register', 'approval_effect', 'none',
          'completed_at', row.completed_at), updated_at = now()
      WHERE id = row.id RETURNING * INTO row;
    END IF;
    PERFORM public.esign_notify(row, 'esign_completed', 'E-signature completed',
      row.subject || ' reached quorum and completed.');
  ELSIF v_signed > 0 OR v_status = 'partially_signed' THEN
    UPDATE public.esign_envelopes SET status = 'partially_signed',
      certificate_ref = COALESCE(NULLIF(btrim(COALESCE(p_json->>'certificate_ref', '')), ''),
                                 certificate_ref),
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
    PERFORM public.esign_notify(row, 'esign_signer_signed', 'A signer signed',
      row.subject || ': ' || v_signed || ' of ' || row.quorum || ' required signatures.');
  ELSE
    UPDATE public.esign_envelopes SET
      status = CASE WHEN v_status = 'delivered' THEN 'delivered' ELSE status END,
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
  END IF;

  INSERT INTO public.esign_webhook_events (provider, idempotency_key, payload_hash, envelope_id,
      external_id, event_type, outcome, detail)
  VALUES (v_provider, v_key, v_hash, row.id, row.external_id, v_status, 'processed',
          'status=' || row.status);
  PERFORM public.ext_audit('esign_envelope_callback', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'event', v_status, 'signed_count', v_signed,
      'quorum', row.quorum, 'landing_status', row.landing_status),
    'E-signature provider callback.');
  RETURN public.esign_envelope_json(row) || jsonb_build_object('duplicate', false);
END $$;

-- ---------------------------------------------------------------------------
-- 6. Void, supersede, sweep (expiry + reminders), verify, events
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.esign_void(p_id uuid, p_reason text,
  p_second_approver uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE; v_second boolean;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.status IN ('voided', 'superseded') THEN
    PERFORM public.wf_err('conflict',
      jsonb_build_object('detail', 'The envelope is already ' || row.status || '.'));
  END IF;
  v_second := COALESCE((row.policy_snapshot->>'void_requires_second')::boolean, false)
              OR row.status = 'completed';
  IF v_second AND (p_second_approver IS NULL OR p_second_approver = public.app_actor()
      OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_second_approver)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'Voiding this envelope needs a second approver different from the actor.'));
  END IF;
  UPDATE public.esign_signers SET status = 'voided', updated_at = now()
  WHERE envelope_id = p_id AND status IN ('pending', 'active');
  UPDATE public.esign_envelopes SET status = 'voided', voided_at = now(),
    voided_by = public.app_actor(), void_reason = btrim(p_reason), next_reminder_at = NULL,
    trust_event = CASE WHEN steering_decision_id IS NULL THEN trust_event
      ELSE trust_event || jsonb_build_object(
        'event_type', 'steering.decision.esign_voided') END,
    returned_at = now(), return_reason = btrim(p_reason),
    version = version + 1, updated_at = now() WHERE id = p_id RETURNING * INTO row;
  IF row.completed_at IS NOT NULL THEN
    PERFORM public.esign_trust_evidence(row, 'voided',
      CASE WHEN COALESCE(row.landed_file_id, row.source_file_id) IS NULL THEN NULL ELSE 'file' END,
      COALESCE(row.landed_file_id, row.source_file_id),
      COALESCE(row.landed_sha256, row.document_sha256));
  END IF;
  PERFORM public.ext_audit('esign_envelope_void', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', 'voided', 'second_approver', p_second_approver), btrim(p_reason));
  PERFORM public.esign_notify(row, 'esign_voided', 'E-signature envelope voided',
    row.subject || ' was voided and must not be relied on.');
  RETURN public.esign_envelope_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.esign_supersede(p_id uuid, p_json jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE old public.esign_envelopes%ROWTYPE; fresh public.esign_envelopes%ROWTYPE;
  v_payload jsonb;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO old FROM public.esign_envelopes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF old.status IN ('voided', 'superseded') THEN
    PERFORM public.wf_err('conflict',
      jsonb_build_object('detail', 'The envelope is already ' || old.status || '.'));
  END IF;
  v_payload := jsonb_build_object(
      'subject', old.subject, 'document_ref', old.document_ref,
      'record_register', old.record_register, 'record_id', old.record_id,
      'party_ref', old.party_ref, 'project_ref', old.project_ref,
      'document_type_code', old.document_type_code, 'policy_role', old.policy_role,
      'routing_mode', old.routing_mode, 'quorum', old.quorum,
      'document_sha256', old.document_sha256, 'source_file_id', old.source_file_id,
      'steering_decision_id', old.steering_decision_id,
      'steering_submission_id', old.steering_submission_id,
      'steering_decision_sha256', old.steering_decision_sha256,
      'steering_evidence_pack_sha256', old.steering_evidence_pack_sha256,
      'signers', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', s.name, 'email', s.email,
          'role', s.role, 'user_id', s.user_id) ORDER BY s.seq)
        FROM public.esign_signers s WHERE s.envelope_id = old.id), old.signers))
    || COALESCE(p_json, '{}'::jsonb);
  -- Close the old round first (same transaction: a failed create rolls this back)
  -- so the one-live-envelope-per-steering-decision index admits the replacement.
  UPDATE public.esign_signers SET status = 'voided', updated_at = now()
  WHERE envelope_id = old.id AND status IN ('pending', 'active');
  UPDATE public.esign_envelopes SET status = 'superseded',
    next_reminder_at = NULL, returned_at = now(), return_reason = btrim(p_reason),
    trust_event = CASE WHEN steering_decision_id IS NULL THEN trust_event
      ELSE trust_event || jsonb_build_object(
        'event_type', 'steering.decision.esign_superseded') END,
    version = version + 1, updated_at = now()
  WHERE id = old.id RETURNING * INTO old;
  fresh := public.esign_create_internal(v_payload, p_reason, old.id);
  UPDATE public.esign_envelopes SET superseded_by_id = fresh.id, updated_at = now()
  WHERE id = old.id RETURNING * INTO old;
  IF old.completed_at IS NOT NULL THEN
    PERFORM public.esign_trust_evidence(old, 'superseded',
      CASE WHEN COALESCE(old.landed_file_id, old.source_file_id) IS NULL THEN NULL ELSE 'file' END,
      COALESCE(old.landed_file_id, old.source_file_id),
      COALESCE(old.landed_sha256, old.document_sha256));
  END IF;
  PERFORM public.ext_audit('esign_envelope_supersede', 'esign_envelope', old.id::text, NULL,
    jsonb_build_object('superseded_by_id', fresh.id), btrim(p_reason));
  PERFORM public.esign_notify(old, 'esign_superseded', 'E-signature envelope superseded',
    old.subject || ' was replaced; signing was re-requested on the new envelope.');
  RETURN jsonb_build_object('superseded', public.esign_envelope_json(old),
                            'envelope', public.esign_envelope_json(fresh));
END $$;

-- Expiry + reminder sweep. Returns the envelopes the API should remind through the provider;
-- internal notification fires here either way, exactly once per reminder slot.
CREATE OR REPLACE FUNCTION public.esign_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE; v_expired integer := 0; v_items jsonb := '[]'::jsonb;
  v_escalated integer := 0; v_resent jsonb := '[]'::jsonb; v_landing jsonb := '[]'::jsonb;
  v_fresh public.esign_envelopes%ROWTYPE; v_threshold integer;
BEGIN
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.ext_require_write();
  ELSIF public.app_ctx_get('job_name') IS DISTINCT FROM 'esign_sweep' THEN
    RAISE EXCEPTION 'permission denied: the sweep runs as a signed-in writer or the esign_sweep job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR row IN
    SELECT * FROM public.esign_envelopes
    WHERE status IN ('sent', 'delivered', 'partially_signed')
      AND expires_at IS NOT NULL AND expires_at < now()
    ORDER BY expires_at LIMIT 200 FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.esign_signers SET status = 'expired', updated_at = now()
    WHERE envelope_id = row.id AND status IN ('pending', 'active');
    UPDATE public.esign_envelopes SET status = 'expired', next_reminder_at = NULL,
      returned_at = now(), return_reason = 'deadline passed',
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
    v_expired := v_expired + 1;
    PERFORM public.ext_audit('esign_envelope_expired', 'esign_envelope', row.id::text, NULL,
      jsonb_build_object('status', 'expired'), 'E-signature deadline passed.');
    PERFORM public.esign_notify(row, 'esign_expired', 'E-signature envelope expired',
      row.subject || ' expired before signing completed.');
    -- Full automation: policy may raise the replacement round itself (bounded), so nobody
    -- has to notice the expiry and re-request by hand. The API job sends the fresh draft.
    IF COALESCE((row.policy_snapshot->>'auto_supersede_on_expiry')::boolean, false)
       AND row.resend_count < COALESCE((row.policy_snapshot->>'auto_resend_max')::integer, 0) THEN
      INSERT INTO public.esign_envelopes (provider, subject, document_ref, record_register,
          record_id, signers, created_by, adapter_id, scope_kind, scope_id, party_ref,
          project_ref, document_type_code, policy_role, requirement, assurance_level,
          routing_mode, quorum, document_sha256, source_file_id, policy_snapshot,
          reminder_interval_hours, max_reminders, supersedes_id, approval_level, resend_count,
          steering_decision_id, steering_submission_id, steering_decision_sha256,
          steering_evidence_pack_sha256, trust_event)
      VALUES (row.provider, row.subject, row.document_ref, row.record_register, row.record_id,
          row.signers, row.created_by, row.adapter_id, row.scope_kind, row.scope_id,
          row.party_ref, row.project_ref, row.document_type_code, row.policy_role,
          row.requirement, row.assurance_level, row.routing_mode, row.quorum,
          row.document_sha256, row.source_file_id, row.policy_snapshot,
          row.reminder_interval_hours, row.max_reminders, row.id, row.approval_level,
          row.resend_count + 1, row.steering_decision_id, row.steering_submission_id,
          row.steering_decision_sha256, row.steering_evidence_pack_sha256,
          CASE WHEN row.steering_decision_id IS NULL THEN '{}'::jsonb
               ELSE row.trust_event || jsonb_build_object(
                 'event_type', 'steering.decision.esign_raised',
                 'supersedes_envelope_id', row.id) END)
      RETURNING * INTO v_fresh;
      INSERT INTO public.esign_signers (envelope_id, seq, name, email, role, user_id)
      SELECT v_fresh.id, seq, name, email, role, user_id FROM public.esign_signers
      WHERE envelope_id = row.id;
      UPDATE public.esign_envelopes SET superseded_by_id = v_fresh.id, updated_at = now()
      WHERE id = row.id;
      v_resent := v_resent || jsonb_build_object('id', v_fresh.id, 'supersedes_id', row.id,
        'subject', v_fresh.subject);
      PERFORM public.ext_audit('esign_envelope_auto_supersede', 'esign_envelope', row.id::text,
        NULL, jsonb_build_object('fresh_id', v_fresh.id, 'resend_count', v_fresh.resend_count),
        'Expired envelope auto-superseded by policy.');
      PERFORM public.esign_notify(v_fresh, 'esign_superseded',
        'Signing re-requested automatically',
        v_fresh.subject || ' expired and a new signing round was raised automatically.');
    END IF;
  END LOOP;
  FOR row IN
    SELECT * FROM public.esign_envelopes
    WHERE status IN ('sent', 'delivered', 'partially_signed')
      AND next_reminder_at IS NOT NULL AND next_reminder_at <= now()
      AND reminder_count < max_reminders
    ORDER BY next_reminder_at LIMIT 200 FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.esign_signers SET reminded_at = now(), reminder_count = reminder_count + 1,
      updated_at = now()
    WHERE envelope_id = row.id AND status = 'active';
    UPDATE public.esign_envelopes SET reminder_count = reminder_count + 1,
      last_reminder_at = now(),
      next_reminder_at = CASE WHEN reminder_count + 1 < max_reminders
        THEN now() + make_interval(hours => reminder_interval_hours) ELSE NULL END,
      version = version + 1, updated_at = now() WHERE id = row.id RETURNING * INTO row;
    v_items := v_items || jsonb_build_object('id', row.id, 'external_id', row.external_id,
      'provider', row.provider, 'adapter_id', row.adapter_id, 'subject', row.subject,
      'reminder_count', row.reminder_count, 'expires_at', row.expires_at);
    PERFORM public.ext_audit('esign_envelope_reminder', 'esign_envelope', row.id::text, NULL,
      jsonb_build_object('reminder_count', row.reminder_count), 'E-signature reminder due.');
    PERFORM public.esign_notify(row, 'esign_reminder', 'E-signature reminder',
      row.subject || ' is still waiting for signatures.');
  END LOOP;
  -- Exception escalation, once per envelope: reminders exhausted while still unsigned, or a
  -- signed copy that failed to land. The follow-up is a central notification with a link to
  -- the raising level and known signer users; the decision stays with people.
  FOR row IN
    SELECT * FROM public.esign_envelopes
    WHERE escalated_at IS NULL AND (
      (status IN ('sent', 'delivered', 'partially_signed') AND max_reminders > 0
        AND reminder_count >= COALESCE(
          NULLIF(policy_snapshot->>'escalate_after_reminders', '')::integer, max_reminders))
      OR landing_status = 'failed')
    ORDER BY created_at LIMIT 200 FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.esign_envelopes SET escalated_at = now(), updated_at = now()
    WHERE id = row.id RETURNING * INTO row;
    v_escalated := v_escalated + 1;
    PERFORM public.ext_audit('esign_envelope_escalated', 'esign_envelope', row.id::text, NULL,
      jsonb_build_object('status', row.status, 'reminder_count', row.reminder_count,
        'landing_status', row.landing_status), 'E-signature exception escalated automatically.');
    PERFORM public.esign_notify(row, 'esign_escalated', 'E-signature needs a decision',
      row.subject || ' was escalated automatically: reminders exhausted or landing failed.');
  END LOOP;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', e.id, 'external_id', e.external_id)
    ORDER BY e.completed_at), '[]'::jsonb) INTO v_landing
  FROM (SELECT * FROM public.esign_envelopes
        WHERE status = 'completed' AND landing_status = 'pending'
        ORDER BY completed_at LIMIT 50) e;
  RETURN jsonb_build_object('expired', v_expired, 'reminders', v_items,
    'escalated', v_escalated, 'auto_superseded', v_resent, 'landing_pending', v_landing);
END $$;

-- Evidence check that never depends on the provider still being enabled (item 10): an old
-- completed envelope stays valid after its adapter is switched off; voided/superseded/expired/
-- declined evidence is reported invalid with the reason, never silently trusted.
CREATE OR REPLACE FUNCTION public.esign_verify(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE; v_signed integer; v_valid boolean; v_reason text;
BEGIN
  PERFORM public.ext_require_read();
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT count(*) FILTER (WHERE status = 'signed') INTO v_signed
  FROM public.esign_signers WHERE envelope_id = row.id;
  v_valid := row.status = 'completed' AND v_signed >= row.quorum
    AND (row.steering_decision_id IS NULL
         OR (row.document_sha256 = row.steering_decision_sha256
             AND row.landing_status IN ('landed', 'not_applicable')))
    AND (row.assurance_level < 3 OR row.pdf_crypto_verified);
  v_reason := CASE WHEN v_valid THEN 'completed with quorum'
                   WHEN row.status = 'completed' AND v_signed < row.quorum
                     THEN 'completed below quorum'
                   WHEN row.status = 'completed' AND row.assurance_level >= 3
                     AND NOT row.pdf_crypto_verified
                     THEN 'assurance 3 without cryptographic PAdES verification'
                   WHEN row.status = 'completed'
                     THEN 'steering fingerprint or landing not verified'
                   ELSE 'envelope is ' || row.status END;
  RETURN jsonb_build_object('id', row.id, 'valid', v_valid, 'reason', v_reason,
    'status', row.status, 'signed_count', v_signed, 'quorum', row.quorum,
    'assurance_level', row.assurance_level, 'requirement', row.requirement,
    'document_ref', row.document_ref, 'document_sha256', row.document_sha256,
    'certificate_ref', row.certificate_ref, 'signed_document_ref', row.signed_document_ref,
    'landing_status', row.landing_status, 'landed_file_id', row.landed_file_id,
    'steering_decision_id', row.steering_decision_id,
    'steering_submission_id', row.steering_submission_id,
    'steering_decision_sha256', row.steering_decision_sha256,
    'steering_evidence_pack_sha256', row.steering_evidence_pack_sha256,
    'trust_event', row.trust_event,
    'pdf_crypto_verified', row.pdf_crypto_verified,
    'pdf_crypto_detail', row.pdf_crypto_detail,
    'fingerprint_match', (row.document_sha256 IS NOT NULL
      AND (row.steering_decision_id IS NULL
           OR row.document_sha256 = row.steering_decision_sha256)),
    'digitally_signed', (v_valid AND row.assurance_level >= 2
      AND row.document_sha256 IS NOT NULL
      AND (row.steering_decision_id IS NULL
           OR row.document_sha256 = row.steering_decision_sha256)
      AND row.landing_status IN ('landed', 'not_applicable')),
    'approval_owner', CASE WHEN row.steering_decision_id IS NOT NULL
      THEN 'steering_committee_register' ELSE 'approval_engine' END,
    'completed_at', row.completed_at, 'voided_at', row.voided_at,
    'superseded_by_id', row.superseded_by_id,
    'adapter_enabled', COALESCE((SELECT a.enabled FROM public.esign_provider_adapters a
                                 WHERE a.id = row.adapter_id), public.ext_enabled('esign')),
    'approval', jsonb_build_object(
      'level', row.approval_level,
      'owner', CASE WHEN row.steering_decision_id IS NOT NULL
        THEN 'steering_committee_register' ELSE 'approval_engine' END,
      'effect', 'none_envelope_only',
      'state', row.status,
      'approving_entity', jsonb_build_object('provider', row.provider, 'quorum', row.quorum,
        'signed_by', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', s.name,
            'email', s.email, 'role', s.role, 'signed_at', s.signed_at) ORDER BY s.seq)
          FROM public.esign_signers s WHERE s.envelope_id = row.id AND s.status = 'signed'),
          '[]'::jsonb)),
      'raised_by', row.created_by,
      'returned_at', row.returned_at, 'return_reason', row.return_reason,
      'effect', CASE WHEN row.landing_status = 'landed' THEN 'signed version landed in slot'
                     WHEN row.status = 'completed' THEN 'landing ' || row.landing_status
                     ELSE 'none yet' END,
      'link', '/integrations/esign/envelopes/' || row.id::text));
END $$;

CREATE OR REPLACE FUNCTION public.esign_events_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'provider', e.provider,
        'event_type', e.event_type, 'outcome', e.outcome, 'detail', e.detail,
        'received_at', e.received_at) ORDER BY e.received_at DESC)
    FROM (SELECT * FROM public.esign_webhook_events WHERE envelope_id = p_id
          ORDER BY received_at DESC LIMIT 200) e), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------------------
-- 7. Adapter + policy settings doors (System Admin, reason, audited)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.esign_adapter_json(p public.esign_provider_adapters)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'scope_kind', p.scope_kind, 'scope_id', p.scope_id,
    'provider', p.provider, 'enabled', p.enabled, 'config', p.config,
    'has_secret', p.secret_enc IS NOT NULL, 'version', p.version, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.esign_adapters_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.esign_adapter_json(a) ORDER BY a.scope_kind, a.scope_id)
    FROM public.esign_provider_adapters a), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.esign_adapter_save(p_json jsonb, p_secret_enc text,
  p_clear_secret boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_provider_adapters%ROWTYPE; before jsonb;
  v_scope text := COALESCE(NULLIF(btrim(p_json->>'scope_kind'), ''), 'global');
  v_scope_id text := CASE WHEN v_scope = 'global' THEN ''
                          ELSE btrim(COALESCE(p_json->>'scope_id', '')) END;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_scope NOT IN ('global', 'party', 'project', 'document_type', 'role')
     OR (v_scope <> 'global' AND v_scope_id = '')
     OR COALESCE(p_json->>'provider', '') NOT IN ('docusign', 'dropbox_sign', 'generic')
     OR jsonb_typeof(COALESCE(p_json->'config', '{}'::jsonb)) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'scope, scope_id (unless global), provider and a config object are required.'));
  END IF;
  SELECT * INTO row FROM public.esign_provider_adapters
  WHERE scope_kind = v_scope AND scope_id = v_scope_id FOR UPDATE;
  before := CASE WHEN row.id IS NULL THEN NULL ELSE public.esign_adapter_json(row) END;
  INSERT INTO public.esign_provider_adapters (scope_kind, scope_id, provider, enabled, config,
      secret_enc, updated_by)
  VALUES (v_scope, v_scope_id, p_json->>'provider',
      COALESCE((p_json->>'enabled')::boolean, false), COALESCE(p_json->'config', '{}'::jsonb),
      CASE WHEN p_clear_secret THEN NULL ELSE p_secret_enc END, public.app_actor())
  ON CONFLICT (scope_kind, scope_id) DO UPDATE SET
    provider = EXCLUDED.provider, enabled = EXCLUDED.enabled, config = EXCLUDED.config,
    secret_enc = CASE WHEN p_clear_secret THEN NULL
                      WHEN p_secret_enc IS NOT NULL THEN p_secret_enc
                      ELSE public.esign_provider_adapters.secret_enc END,
    version = public.esign_provider_adapters.version + 1,
    updated_by = public.app_actor(), updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('esign_adapter_save', 'esign_provider_adapter', row.id::text, before,
    public.esign_adapter_json(row), btrim(p_reason));
  RETURN public.esign_adapter_json(row);
END $$;

-- Server-only: the adapter (config + encrypted secret) an envelope must use. Signed-in writers,
-- or the signed esign_callback / ext_verify jobs (webhook verification for old envelopes).
CREATE OR REPLACE FUNCTION public.esign_adapter_for(p_envelope uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE; v_adapter public.esign_provider_adapters%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') NOT IN ('esign_callback', 'ext_verify', 'esign_sweep') THEN
      RAISE EXCEPTION 'permission denied: adapter secrets are read only by signed jobs'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.ext_require_write();
  END IF;
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_envelope;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.adapter_id IS NOT NULL THEN
    SELECT * INTO v_adapter FROM public.esign_provider_adapters WHERE id = row.adapter_id;
  END IF;
  RETURN jsonb_build_object('envelope_id', row.id, 'provider', row.provider,
    'adapter_id', v_adapter.id, 'adapter_enabled', v_adapter.enabled,
    'config', COALESCE(v_adapter.config, '{}'::jsonb), 'secret_enc', v_adapter.secret_enc);
END $$;

CREATE OR REPLACE FUNCTION public.esign_policy_json(p public.esign_policy_rules) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'scope_kind', p.scope_kind, 'scope_id', p.scope_id,
    'enabled', p.enabled, 'requirement', p.requirement, 'assurance_level', p.assurance_level,
    'routing_mode', p.routing_mode, 'quorum', p.quorum, 'expiry_days', p.expiry_days,
    'reminder_interval_hours', p.reminder_interval_hours, 'max_reminders', p.max_reminders,
    'void_requires_second', p.void_requires_second, 'approval_level', p.approval_level, 'auto_send', p.auto_send,
    'escalate_after_reminders', p.escalate_after_reminders,
    'auto_supersede_on_expiry', p.auto_supersede_on_expiry, 'auto_resend_max', p.auto_resend_max,
    'version', p.version,
    'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.esign_policies_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.esign_policy_json(r) ORDER BY r.scope_kind, r.scope_id)
    FROM public.esign_policy_rules r), '[]'::jsonb),
    'defaults', public.esign_resolve_policy(NULL, NULL, NULL, NULL));
END $$;

CREATE OR REPLACE FUNCTION public.esign_policy_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_policy_rules%ROWTYPE; before jsonb;
  v_scope text := COALESCE(NULLIF(btrim(p_json->>'scope_kind'), ''), 'global');
  v_scope_id text := CASE WHEN v_scope = 'global' THEN ''
                          ELSE btrim(COALESCE(p_json->>'scope_id', '')) END;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_scope NOT IN ('global', 'party', 'project', 'document_type', 'role')
     OR (v_scope <> 'global' AND v_scope_id = '') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'scope and scope_id (unless global) are required.'));
  END IF;
  SELECT * INTO row FROM public.esign_policy_rules
  WHERE scope_kind = v_scope AND scope_id = v_scope_id FOR UPDATE;
  before := CASE WHEN row.id IS NULL THEN NULL ELSE public.esign_policy_json(row) END;
  INSERT INTO public.esign_policy_rules (scope_kind, scope_id, enabled, requirement,
      assurance_level, routing_mode, quorum, expiry_days, reminder_interval_hours, max_reminders,
      void_requires_second, approval_level, auto_send, escalate_after_reminders,
      auto_supersede_on_expiry, auto_resend_max, updated_by)
  VALUES (v_scope, v_scope_id, NULLIF(p_json->>'enabled', '')::boolean,
      NULLIF(p_json->>'requirement', ''), NULLIF(p_json->>'assurance_level', '')::integer,
      NULLIF(p_json->>'routing_mode', ''), NULLIF(p_json->>'quorum', '')::integer,
      NULLIF(p_json->>'expiry_days', '')::integer,
      NULLIF(p_json->>'reminder_interval_hours', '')::integer,
      NULLIF(p_json->>'max_reminders', '')::integer,
      NULLIF(p_json->>'void_requires_second', '')::boolean,
      NULLIF(btrim(p_json->>'approval_level'), ''), NULLIF(p_json->>'auto_send', '')::boolean,
      NULLIF(p_json->>'escalate_after_reminders', '')::integer,
      NULLIF(p_json->>'auto_supersede_on_expiry', '')::boolean,
      NULLIF(p_json->>'auto_resend_max', '')::integer, public.app_actor())
  ON CONFLICT (scope_kind, scope_id) DO UPDATE SET
    enabled = EXCLUDED.enabled, requirement = EXCLUDED.requirement,
    assurance_level = EXCLUDED.assurance_level, routing_mode = EXCLUDED.routing_mode,
    quorum = EXCLUDED.quorum, expiry_days = EXCLUDED.expiry_days,
    reminder_interval_hours = EXCLUDED.reminder_interval_hours,
    max_reminders = EXCLUDED.max_reminders, void_requires_second = EXCLUDED.void_requires_second,
    approval_level = EXCLUDED.approval_level, auto_send = EXCLUDED.auto_send,
    escalate_after_reminders = EXCLUDED.escalate_after_reminders,
    auto_supersede_on_expiry = EXCLUDED.auto_supersede_on_expiry,
    auto_resend_max = EXCLUDED.auto_resend_max,
    version = public.esign_policy_rules.version + 1,
    updated_by = public.app_actor(), updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('esign_policy_save', 'esign_policy_rule', row.id::text, before,
    public.esign_policy_json(row), btrim(p_reason));
  RETURN public.esign_policy_json(row);
END $$;

-- Scheduler switch for the hourly automation tick (1097 registry; missing row would mean ON,
-- the row makes it visible and switchable in Settings > Logs > Scheduler).
DO $$
BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence)
    VALUES ('esign_sweep', 'E-signature sweep (expiry, reminders, escalation, landing)',
            'مسح التوقيع الإلكتروني (مهلة، تذكير، تصعيد، هبوط)', 'hourly')
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- Data reset: KEEP (signing evidence, webhook ledger and the settings that produced it).
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021409_esign_envelope_lifecycle).
SELECT public.cat_reset_table_upsert('esign_provider_adapters', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021409_esign_envelope_lifecycle)');
SELECT public.cat_reset_table_upsert('esign_policy_rules', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021409_esign_envelope_lifecycle)');
SELECT public.cat_reset_table_upsert('esign_signers', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021409_esign_envelope_lifecycle)');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['esign_notify(esign_envelopes,text,text,text)',
      'esign_resolve_policy(text,text,text,text)', 'esign_resolve_adapter(text,text,text,text)',
      'esign_signer_json(esign_signers)', 'esign_envelope_json(esign_envelopes)',
      'esign_create_internal(jsonb,text,uuid)', 'esign_create(jsonb,text)', 'esign_list()',
      'esign_get(uuid)', 'esign_mark_sent(uuid,text,text)',
      'esign_land_internal(esign_envelopes,jsonb)', 'esign_land(uuid,jsonb)',
      'esign_callback(jsonb)', 'esign_void(uuid,text,uuid)', 'esign_supersede(uuid,jsonb,text)',
      'esign_sweep()', 'esign_verify(uuid)', 'esign_events_json(uuid)',
      'esign_adapter_json(esign_provider_adapters)', 'esign_adapters_json()',
      'esign_adapter_save(jsonb,text,boolean,text)', 'esign_adapter_for(uuid)',
      'esign_policy_json(esign_policy_rules)', 'esign_policies_json()',
      'esign_policy_save(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.notify(text,text,uuid,uuid[],text,text,text),
    public.ext_enabled(text), public.ext_require_enabled(text), public.ext_require_read(),
    public.ext_require_write(),
    public.ext_audit(text,text,text,jsonb,jsonb,text), public.wf_err(text,jsonb),
    public.calc_require_admin(text,boolean), public.calc_require_reason(text),
    public.app_has_permission(uuid,text,"PermissionAction"),
    public.app_actor_is_admin(text,"PermissionAction",integer[])
    TO sham_definer;
  GRANT SELECT, INSERT, UPDATE ON public.document_files, public.document_slots TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.esign_create(jsonb,text), public.esign_list(),
      public.esign_get(uuid), public.esign_mark_sent(uuid,text,text),
      public.esign_land(uuid,jsonb), public.esign_callback(jsonb),
      public.esign_void(uuid,text,uuid), public.esign_supersede(uuid,jsonb,text),
      public.esign_sweep(), public.esign_verify(uuid), public.esign_events_json(uuid),
      public.esign_adapters_json(), public.esign_adapter_save(jsonb,text,boolean,text),
      public.esign_adapter_for(uuid), public.esign_policies_json(),
      public.esign_policy_save(jsonb,text)
      TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('esign_envelope_lifecycle_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'esign_envelope_lifecycle',
          'tables', jsonb_build_array('esign_test_runs', 'esign_provider_adapters',
            'esign_policy_rules', 'esign_signers', 'esign_webhook_events')),
        'E-signature provider auth + test-send and envelope lifecycle: routing/quorum, deadline/reminders, signed idempotent webhook, landing, void/supersede (migration 12314).');

-- ARC-08: row-level security on the new table(s) in the same migration (202701021409_esign_envelope_lifecycle); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.ext_integration_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_integration_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.ext_integration_settings FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.esign_envelopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esign_envelopes FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.esign_envelopes FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.esign_test_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esign_test_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.esign_test_runs FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.esign_provider_adapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esign_provider_adapters FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.esign_provider_adapters FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.esign_policy_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esign_policy_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.esign_policy_rules FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.esign_signers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esign_signers FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_owner_read ON public.esign_signers FOR SELECT TO sham_app, pmis_app USING (user_id = public.app_actor());
ALTER TABLE public.esign_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esign_webhook_events FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.esign_webhook_events FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
