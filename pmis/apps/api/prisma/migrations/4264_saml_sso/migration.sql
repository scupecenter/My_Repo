-- 4264_saml_sso (FT-03, features best-practice review 2026-12-05): SAML 2.0 single sign-on against any IdP (Okta, Azure AD, ...).
-- Mirror: db/sql/4264_saml_sso.sql (kept identical).
--
-- WHAT THIS ADDS (and nothing else):
--   1. The 'saml' value of the AuthMethod enum, so a session can record a SAML sign-in (auth_session_create takes the method as ::"AuthMethod").
--   2. saml_idps: one row per identity provider (entity id, SSO/SLO URLs, signing certificate, attribute mapping, JIT provisioning, per-IdP
--      SSO enforcement). Written only through saml_idp_save / saml_idp_delete, which require admin.settings edit and audit.
--   3. saml_sp_config: the single service-provider row (entity id, ACS URL, enabled, optimistic-concurrency version), written only through
--      admin_set_saml_sp. The SP has no signing key in this slice, so AuthnRequests are unsigned and metadata carries no KeyDescriptor;
--      the IdP side is the trust anchor: the ACS accepts only a Response whose Issuer is a configured enabled IdP, whose Audience is this
--      SP, whose Conditions hold, whose signature verifies against the stored IdP certificate, and whose assertion id was never seen before.
--   4. saml_used_assertions: one row per accepted assertion id, per IdP (the assertion id alone is the key: a captured assertion cannot be replayed under a new Response wrapper), so a captured Response cannot be replayed
--      inside its validity window. Rows expire; the table is never read as data, only probed by saml_assertion_seen.
--      The login redirect reads one IdP's SSO URL through saml_idp_login_json (the app role has no direct table read).
--   5. users.saml_idp_id + users.saml_subject: the link of an account to its IdP subject (unique per IdP). saml_link_user resolves a
--      verified assertion to an account: by the linked subject; otherwise an EXISTING account is linked by email ONLY when the IdP's
--      allowed_domains (saml_idps, empty = no linking) holds the email's domain AND an admin allowed that account to link
--      (users.saml_link_allowed, set only by admin_allow_saml_link with a reason and audit; cleared when the link is made); otherwise it
--      refuses. Just-in-time provisioning only ever creates a NEW account, and only when the IdP allows it (and the domain matches, when the list is set). saml_local_blocked tells local sign-in that a linked account must use SSO.
--   6. The two tables are KEEP rows in data_reset_plan() (patched in place, 0890 pattern): identity configuration belongs to the
--      organisation, like the API tokens.
-- What it does NOT add: no SCIM provisioning (FT-27, LATER), no SLO endpoint, no SP request signing.
-- Web wiring: the sign-in page (Login.tsx) reads GET /auth/saml/providers and links to GET /auth/saml/login/:id. Local sign-in is
-- untouched except for accounts linked to an enforcing IdP, which must use SSO.
-- Additive. SAFE TO REPEAT.

ALTER TYPE "AuthMethod" ADD VALUE IF NOT EXISTS 'saml';

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The tables
-- ---------------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.saml_sp_config (
  id         integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  entity_id  text NOT NULL CHECK (char_length(btrim(entity_id)) BETWEEN 1 AND 512),
  acs_url    text NOT NULL CHECK (acs_url ~ '^https://[^/[:space:]]+'),
  enabled    boolean NOT NULL DEFAULT false,
  version    integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id)
);
COMMENT ON TABLE public.saml_sp_config IS '4264: the single SAML service-provider row. Disabled until an admin sets the entity id and ACS URL; the ACS refuses every Response while disabled.';
REVOKE ALL ON public.saml_sp_config FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.saml_sp_config TO pmis_definer;

CREATE TABLE IF NOT EXISTS public.saml_idps (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id             text NOT NULL UNIQUE CHECK (char_length(btrim(entity_id)) BETWEEN 1 AND 512),
  label                 text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  sso_url               text NOT NULL CHECK (sso_url ~ '^https://[^/[:space:]]+'),
  slo_url               text CHECK (slo_url IS NULL OR slo_url ~ '^https://[^/[:space:]]+'),
  certificate           text NOT NULL CHECK (certificate ~ '^-----BEGIN CERTIFICATE-----'),
  nameid_format         text NOT NULL DEFAULT 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'
                        CHECK (nameid_format IN ('urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
                                                'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
                                                'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
                                                'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified')),
  email_attribute       text NOT NULL DEFAULT 'email' CHECK (email_attribute ~ '^[A-Za-z0-9._:/-]{1,128}$'),
  first_name_attribute  text NOT NULL DEFAULT 'firstName' CHECK (first_name_attribute ~ '^[A-Za-z0-9._:/-]{1,128}$'),
  last_name_attribute   text NOT NULL DEFAULT 'lastName' CHECK (last_name_attribute ~ '^[A-Za-z0-9._:/-]{1,128}$'),
  jit_provision         boolean NOT NULL DEFAULT false,
  enforce_sso           boolean NOT NULL DEFAULT false,
  allowed_domains       text[] NOT NULL DEFAULT ARRAY[]::text[] CHECK (cardinality(allowed_domains) <= 50),
  enabled               boolean NOT NULL DEFAULT true,
  version               integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by            uuid NOT NULL REFERENCES users (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  updated_by            uuid REFERENCES users (id)
);
CREATE INDEX IF NOT EXISTS saml_idps_entity ON public.saml_idps (entity_id);
COMMENT ON TABLE public.saml_idps IS '4264: SAML 2.0 identity providers. The certificate is the trust anchor: the ACS verifies the Response signature against it. Rows are never deleted while an account links to them.';
REVOKE ALL ON public.saml_idps FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saml_idps TO pmis_definer;

CREATE TABLE IF NOT EXISTS public.saml_used_assertions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idp_id       uuid NOT NULL REFERENCES public.saml_idps (id) ON DELETE CASCADE,
  assertion_id text NOT NULL CHECK (char_length(assertion_id) BETWEEN 1 AND 256),
  expires_at   timestamptz NOT NULL,
  seen_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idp_id, assertion_id)
);
CREATE INDEX IF NOT EXISTS saml_used_assertions_expiry ON public.saml_used_assertions (expires_at);
COMMENT ON TABLE public.saml_used_assertions IS '4264: assertion ids already accepted, so a captured Response cannot be replayed inside its validity window. Rows are probes, never data.';
REVOKE ALL ON public.saml_used_assertions FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON public.saml_used_assertions TO pmis_definer;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS saml_idp_id uuid REFERENCES public.saml_idps (id) ON DELETE RESTRICT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS saml_subject text CHECK (saml_subject IS NULL OR char_length(saml_subject) BETWEEN 1 AND 512);
CREATE UNIQUE INDEX IF NOT EXISTS users_saml_subject ON public.users (saml_idp_id, saml_subject) WHERE saml_idp_id IS NOT NULL AND saml_subject IS NOT NULL;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS saml_link_allowed boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.users.saml_link_allowed IS '4264: an admin allowed this existing account to be linked to an IdP at its next SAML sign-in (admin_allow_saml_link). Cleared when the link is made.';
COMMENT ON COLUMN public.users.saml_idp_id IS '4264: the IdP a SAML sign-in linked this account to (null = never signed in with SAML).';
COMMENT ON COLUMN public.users.saml_subject IS '4264: the NameID the IdP asserted for this account.';

CREATE OR REPLACE FUNCTION public.saml_guarded() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_in_admin_path() THEN
    RAISE EXCEPTION 'permission denied: SAML configuration changes only through its audited functions (migration 4264)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_saml_sp_config_guarded ON public.saml_sp_config;
CREATE TRIGGER b_saml_sp_config_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.saml_sp_config FOR EACH ROW EXECUTE FUNCTION public.saml_guarded();
DROP TRIGGER IF EXISTS b_saml_idps_guarded ON public.saml_idps;
CREATE TRIGGER b_saml_idps_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.saml_idps FOR EACH ROW EXECUTE FUNCTION public.saml_guarded();
DROP TRIGGER IF EXISTS b_saml_used_assertions_guarded ON public.saml_used_assertions;
CREATE TRIGGER b_saml_used_assertions_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.saml_used_assertions FOR EACH ROW EXECUTE FUNCTION public.saml_guarded();

-- Row-level security (S-13): these tables are read and written only by the SECURITY DEFINER functions below (owner pmis_definer); no app role has any grant.
-- RLS is enabled and forced with one definer policy, so a future grant to another role exposes no row without its own policy.
ALTER TABLE public.saml_sp_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saml_sp_config FORCE ROW LEVEL SECURITY;
ALTER TABLE public.saml_idps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saml_idps FORCE ROW LEVEL SECURITY;
ALTER TABLE public.saml_used_assertions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saml_used_assertions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON public.saml_sp_config;
CREATE POLICY rls_definer ON public.saml_sp_config FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_definer ON public.saml_idps;
CREATE POLICY rls_definer ON public.saml_idps FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_definer ON public.saml_used_assertions;
CREATE POLICY rls_definer ON public.saml_used_assertions FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The service-provider row
-- ---------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.saml_sp_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.saml_sp_config%ROWTYPE;
BEGIN
  -- grant-gate: public SP metadata reader (same fields as the public /auth/saml/metadata route: entity id, ACS URL, enabled flag, version); no secret leaves it.
  SELECT * INTO r FROM public.saml_sp_config WHERE id = 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('entity_id', '', 'acs_url', '', 'enabled', false, 'version', 0); END IF;
  RETURN jsonb_build_object('entity_id', r.entity_id, 'acs_url', r.acs_url, 'enabled', r.enabled, 'version', r.version,
    'updated_at', r.updated_at);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_saml_sp(p_entity_id text, p_acs_url text, p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_sp_config%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(btrim(coalesce(p_entity_id, ''))) NOT BETWEEN 1 AND 512 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An entity id of 1 to 512 characters.')); END IF;
  IF coalesce(p_acs_url, '') !~ '^https://[^/[:space:]]+' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An https ACS URL.')); END IF;
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is required.')); END IF;
  SELECT * INTO cur FROM public.saml_sp_config WHERE id = 1 FOR UPDATE;
  IF FOUND THEN
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The SAML configuration changed. Reload and try again.')); END IF;
    before := jsonb_build_object('entity_id', cur.entity_id, 'acs_url', cur.acs_url, 'enabled', cur.enabled, 'version', cur.version);
    UPDATE public.saml_sp_config SET entity_id = btrim(p_entity_id), acs_url = btrim(p_acs_url), enabled = p_enabled,
      version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor() WHERE id = 1;
  ELSE
    IF p_version IS NOT NULL AND p_version <> 0 THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The SAML configuration changed. Reload and try again.')); END IF;
    before := NULL;
    INSERT INTO public.saml_sp_config (id, entity_id, acs_url, enabled, version, updated_by)
    VALUES (1, btrim(p_entity_id), btrim(p_acs_url), p_enabled, 1, public.app_actor());
  END IF;
  SELECT * INTO cur FROM public.saml_sp_config WHERE id = 1;
  PERFORM public.log_audit_write('saml_sp_save', 'saml_sp_config', '1', before,
    jsonb_build_object('entity_id', cur.entity_id, 'acs_url', cur.acs_url, 'enabled', cur.enabled, 'version', cur.version), btrim(p_reason));
  RETURN public.saml_sp_json();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The identity providers
-- ---------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.saml_cert_sha256(p_certificate text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(replace(replace(replace(replace(p_certificate, '-----BEGIN CERTIFICATE-----', ''), '-----END CERTIFICATE-----', ''), chr(10), ''), chr(13), ''), 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION public.saml_idps_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'saml: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'entity_id', i.entity_id, 'label', i.label,
      'sso_url', i.sso_url, 'slo_url', i.slo_url, 'nameid_format', i.nameid_format, 'email_attribute', i.email_attribute,
      'first_name_attribute', i.first_name_attribute, 'last_name_attribute', i.last_name_attribute,
      'jit_provision', i.jit_provision, 'enforce_sso', i.enforce_sso, 'allowed_domains', to_jsonb(i.allowed_domains), 'enabled', i.enabled, 'version', i.version,
      'cert_sha256', public.saml_cert_sha256(i.certificate), 'created_at', i.created_at, 'updated_at', i.updated_at,
      'linked_users', (SELECT count(*) FROM public.users u WHERE u.saml_idp_id = i.id)) ORDER BY i.label), '[]'::jsonb)
      FROM public.saml_idps i),
    'sp', public.saml_sp_json());
END $$;

CREATE OR REPLACE FUNCTION public.saml_idps_public_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: the sign-in page list, public by design: id, label and entity id of the ENABLED IdPs and the SP enabled flag; no certificate or attribute map.
  SELECT jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'label', i.label, 'entity_id', i.entity_id) ORDER BY i.label), '[]'::jsonb),
    'enabled', coalesce((SELECT s.enabled FROM public.saml_sp_config s WHERE s.id = 1), false))
  FROM public.saml_idps i WHERE i.enabled
$$;

CREATE OR REPLACE FUNCTION public.saml_idp_save(p_id uuid, p_entity_id text, p_label text, p_sso_url text, p_slo_url text,
  p_certificate text, p_nameid_format text, p_email_attribute text, p_first_name_attribute text, p_last_name_attribute text,
  p_jit_provision boolean, p_enforce_sso boolean, p_enabled boolean, p_reason text, p_version integer, p_allowed_domains text[] DEFAULT ARRAY[]::text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_idps%ROWTYPE; before jsonb; after jsonb; cert text; rid uuid; doms text[]; d text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(btrim(coalesce(p_entity_id, ''))) NOT BETWEEN 1 AND 512 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An entity id of 1 to 512 characters.')); END IF;
  IF char_length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 120 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A label of 1 to 120 characters.')); END IF;
  IF coalesce(p_sso_url, '') !~ '^https://[^/[:space:]]+' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An https SSO URL.')); END IF;
  IF p_slo_url IS NOT NULL AND btrim(p_slo_url) <> '' AND btrim(p_slo_url) !~ '^https://[^/[:space:]]+' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An https SLO URL, or empty.')); END IF;
  cert := btrim(coalesce(p_certificate, ''));
  -- An update with no certificate keeps the stored one; a new provider must bring one.
  IF cert = '' AND p_id IS NOT NULL THEN cert := NULL; END IF;
  IF cert IS NOT NULL AND (cert !~ '^-----BEGIN CERTIFICATE-----' OR cert !~ '-----END CERTIFICATE-----$') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A PEM certificate.')); END IF;
  IF p_nameid_format NOT IN ('urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
      'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent', 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
      'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A known NameID format.')); END IF;
  IF coalesce(p_email_attribute, '') !~ '^[A-Za-z0-9._:/-]{1,128}$' OR coalesce(p_first_name_attribute, '') !~ '^[A-Za-z0-9._:/-]{1,128}$'
     OR coalesce(p_last_name_attribute, '') !~ '^[A-Za-z0-9._:/-]{1,128}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Attribute names of 1 to 128 letters, digits, dot, underscore, colon, slash or dash.')); END IF;
  SELECT coalesce(array_agg(DISTINCT lower(btrim(x)) ORDER BY lower(btrim(x))), ARRAY[]::text[]) INTO doms FROM unnest(coalesce(p_allowed_domains, ARRAY[]::text[])) x WHERE btrim(x) <> '';
  FOREACH d IN ARRAY doms LOOP
    IF d !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' OR char_length(d) > 253 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Allowed domains are plain domain names such as example.com (no @, no spaces).'));
    END IF;
  END LOOP;
  IF cardinality(doms) > 50 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'At most 50 allowed domains.')); END IF;
  IF p_jit_provision IS NULL OR p_enforce_sso IS NULL OR p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'jit_provision, enforce_sso and enabled are required.')); END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.saml_idps WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This provider changed. Reload and try again.')); END IF;
    before := jsonb_build_object('entity_id', cur.entity_id, 'label', cur.label, 'sso_url', cur.sso_url, 'enabled', cur.enabled, 'allowed_domains', to_jsonb(cur.allowed_domains), 'version', cur.version);
    UPDATE public.saml_idps SET entity_id = btrim(p_entity_id), label = btrim(p_label), sso_url = btrim(p_sso_url),
      slo_url = NULLIF(btrim(coalesce(p_slo_url, '')), ''), certificate = coalesce(cert, cur.certificate), nameid_format = p_nameid_format,
      email_attribute = p_email_attribute, first_name_attribute = p_first_name_attribute, last_name_attribute = p_last_name_attribute,
      jit_provision = p_jit_provision, enforce_sso = p_enforce_sso, allowed_domains = doms, enabled = p_enabled, version = version + 1,
      updated_at = clock_timestamp(), updated_by = public.app_actor() WHERE id = p_id;
    rid := p_id;
  ELSE
    IF p_version IS NOT NULL AND p_version <> 0 THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This provider changed. Reload and try again.')); END IF;
    before := NULL;
    INSERT INTO public.saml_idps (entity_id, label, sso_url, slo_url, certificate, nameid_format, email_attribute,
      first_name_attribute, last_name_attribute, jit_provision, enforce_sso, allowed_domains, enabled, created_by, updated_by)
    VALUES (btrim(p_entity_id), btrim(p_label), btrim(p_sso_url), NULLIF(btrim(coalesce(p_slo_url, '')), ''), cert, p_nameid_format,
      p_email_attribute, p_first_name_attribute, p_last_name_attribute, p_jit_provision, p_enforce_sso, doms, p_enabled,
      public.app_actor(), public.app_actor()) RETURNING id INTO rid;
  END IF;
  SELECT * INTO cur FROM public.saml_idps WHERE id = rid;
  after := jsonb_build_object('id', rid, 'entity_id', cur.entity_id, 'label', cur.label, 'sso_url', cur.sso_url, 'enabled', cur.enabled,
    'enforce_sso', cur.enforce_sso, 'jit_provision', cur.jit_provision, 'allowed_domains', to_jsonb(cur.allowed_domains), 'version', cur.version, 'cert_sha256', public.saml_cert_sha256(cur.certificate));
  PERFORM public.log_audit_write('saml_idp_save', 'saml_idp', rid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.saml_idp_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_idps%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.saml_idps WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.saml_idp_id = p_id) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Accounts are linked to this provider. Disable it instead.'));
  END IF;
  DELETE FROM public.saml_idps WHERE id = p_id;
  PERFORM public.log_audit_write('saml_idp_delete', 'saml_idp', p_id::text,
    jsonb_build_object('entity_id', cur.entity_id, 'label', cur.label), NULL, btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', p_id);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The ACS doors: no session, so these are the only way the unauthenticated assertion path reads or writes
-- ---------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.saml_idp_for_issuer(p_issuer text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: pre-session ACS reader (no actor exists yet; the API verifies the signature). Tighten-only: nothing is returned unless the IdP and the SP are both enabled, so a disabled IdP does not hand out its certificate or attribute map.
  SELECT CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object('id', i.id, 'entity_id', i.entity_id, 'label', i.label,
    'certificate', i.certificate, 'nameid_format', i.nameid_format, 'email_attribute', i.email_attribute,
    'first_name_attribute', i.first_name_attribute, 'last_name_attribute', i.last_name_attribute,
    'jit_provision', i.jit_provision, 'enforce_sso', i.enforce_sso, 'enabled', i.enabled) END
  FROM public.saml_idps i WHERE i.entity_id = btrim(p_issuer) AND i.enabled
    AND coalesce((SELECT c.enabled FROM public.saml_sp_config c WHERE c.id = 1), false)
$$;

-- The login redirect needs only the SSO URL and NameID format of one IdP (public data; the certificate never leaves the ACS door).
CREATE OR REPLACE FUNCTION public.saml_idp_login_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE i public.saml_idps%ROWTYPE;
BEGIN
  -- grant-gate: pre-session login redirect reader (no actor exists yet). Tighten-only proof: an unknown id, a disabled IdP or a disabled SP answer NULL (the API answers 404 for all three); only the public SSO URL and NameID format leave it, never the certificate.
  IF p_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO i FROM public.saml_idps x WHERE x.id = p_id AND x.enabled;
  IF NOT FOUND OR NOT coalesce((SELECT c.enabled FROM public.saml_sp_config c WHERE c.id = 1), false) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', i.id, 'sso_url', i.sso_url, 'nameid_format', i.nameid_format, 'enabled', i.enabled);
END $$;

CREATE OR REPLACE FUNCTION public.saml_assertion_seen(p_idp uuid, p_assertion_id text, p_expires_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- grant-gate: pre-session ACS door (no actor exists yet; the signature is verified in the API). Door proof, tighten-only: the ACS only gets here with an enabled IdP and a validated assertion, so the DB refuses anything else: an unknown or disabled IdP, an empty or oversized id, an expiry outside one day either side of now.
  IF p_idp IS NULL OR NOT EXISTS (SELECT 1 FROM public.saml_idps i WHERE i.id = p_idp AND i.enabled)
     OR p_assertion_id IS NULL OR length(p_assertion_id) NOT BETWEEN 1 AND 512
     OR p_expires_at IS NULL OR p_expires_at < now() - interval '1 day' OR p_expires_at > now() + interval '1 day' THEN
    RAISE EXCEPTION 'saml assertion refused' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.saml_used_assertions WHERE expires_at < now() - interval '1 day';
  INSERT INTO public.saml_used_assertions (idp_id, assertion_id, expires_at)
  VALUES (p_idp, p_assertion_id, p_expires_at) ON CONFLICT (idp_id, assertion_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  -- proof for saml_link_user, transaction-local: a new assertion of this IdP was accepted in this very transaction
  IF n = 1 THEN PERFORM set_config('app.saml_replay_ok', p_idp::text, true); END IF;
  RETURN n = 0;
END $$;

CREATE OR REPLACE FUNCTION public.saml_link_user(p_idp uuid, p_subject text, p_email text, p_display_name text, p_jit boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE; mail text := lower(btrim(coalesce(p_email, ''))); name text; uid uuid; doms text[]; dom text;
BEGIN
  -- grant-gate: pre-session ACS door (no actor exists yet). Door proof, tighten-only: only after saml_assertion_seen accepted a new assertion of this same enabled IdP in this transaction (saml.service.ts runs both in one transaction); one assertion links once.
  IF p_idp IS NULL OR current_setting('app.saml_replay_ok', true) IS DISTINCT FROM p_idp::text
     OR NOT EXISTS (SELECT 1 FROM public.saml_idps i WHERE i.id = p_idp AND i.enabled) THEN
    RAISE EXCEPTION 'saml link refused' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('app.saml_replay_ok', '', true);
  IF mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The assertion carries no usable email address.')); END IF;
  SELECT * INTO u FROM public.users WHERE saml_idp_id = p_idp AND saml_subject = p_subject;
  IF FOUND THEN
    IF u.status NOT IN ('active', 'pending_assignment') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account cannot sign in.')); END IF;
    RETURN u.id;
  END IF;
  SELECT allowed_domains INTO doms FROM public.saml_idps WHERE id = p_idp;
  dom := lower(split_part(mail, '@', 2));
  SELECT * INTO u FROM public.users WHERE email = mail;
  IF FOUND THEN
    -- No silent link by email: the IdP must be trusted for this domain AND an admin must have allowed this very account to link.
    IF u.saml_idp_id IS NOT NULL AND u.saml_idp_id <> p_idp THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This email is linked to another identity provider.')); END IF;
    IF u.saml_idp_id IS NOT NULL THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is linked to another identity.')); END IF;
    IF coalesce(cardinality(doms), 0) = 0 OR NOT (dom = ANY (doms)) OR NOT u.saml_link_allowed THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account is not allowed to link to this identity provider.'));
    END IF;
    IF u.status NOT IN ('active', 'pending_assignment') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account cannot sign in.')); END IF;
    UPDATE public.users SET saml_idp_id = p_idp, saml_subject = p_subject, saml_link_allowed = false, updated_at = clock_timestamp() WHERE id = u.id;
    PERFORM public.log_audit_write('saml_link', 'user', u.id::text, jsonb_build_object('saml_idp_id', u.saml_idp_id),
      jsonb_build_object('saml_idp_id', p_idp, 'saml_subject', p_subject), 'SAML sign-in linked this account (admin allowed the link, domain ' || dom || ').');
    RETURN u.id;
  END IF;
  IF NOT p_jit THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No account for this identity.')); END IF;
  IF coalesce(cardinality(doms), 0) > 0 AND NOT (dom = ANY (doms)) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This email domain is not allowed for this identity provider.')); END IF;
  name := btrim(coalesce(p_display_name, ''));
  IF name = '' THEN name := split_part(mail, '@', 1); END IF;
  INSERT INTO public.users (email, display_name, status, saml_idp_id, saml_subject)
  VALUES (mail, left(name, 200), 'pending_assignment', p_idp, p_subject) RETURNING id INTO uid;
  PERFORM public.log_audit_write('saml_provision', 'user', uid::text, NULL,
    jsonb_build_object('email', mail, 'saml_idp_id', p_idp), 'Just-in-time provisioning at first SAML sign-in.');
  RETURN uid;
END $$;

-- The admin's explicit "allow this account to link to an identity provider" (or take it back). One account, one reason, audited.
CREATE OR REPLACE FUNCTION public.admin_allow_saml_link(p_user uuid, p_allow boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_allow IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'allow is required.')); END IF;
  SELECT * INTO u FROM public.users WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF u.saml_idp_id IS NOT NULL THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is already linked.')); END IF;
  IF u.saml_link_allowed = p_allow THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.')); END IF;
  UPDATE public.users SET saml_link_allowed = p_allow, updated_at = clock_timestamp() WHERE id = p_user;
  PERFORM public.log_audit_write('saml_link_allow', 'user', p_user::text, jsonb_build_object('saml_link_allowed', u.saml_link_allowed),
    jsonb_build_object('saml_link_allowed', p_allow), btrim(p_reason));
  RETURN jsonb_build_object('user_id', p_user, 'saml_link_allowed', p_allow);
END $$;

CREATE OR REPLACE FUNCTION public.saml_local_blocked(p_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Gate (tighten-only): a signed-in actor or any signed job context; the local sign-in path has no session yet, so the API runs this call under the named signed context 'local_signin' (app_ctx_get reads the context signed by app_begin, never a plain setting). One boolean for one account id; a NULL id answers false.
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'saml local blocked: session or signed context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_user IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.users u JOIN public.saml_idps i ON i.id = u.saml_idp_id
    WHERE u.id = p_user AND i.enabled AND i.enforce_sso);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Data reset: KEEP (identity configuration belongs to the organisation, like the API tokens)
-- ---------------------------------------------------------------------------------------------------------------------

DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('saml_idps' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''saml_idps'', ''saml_sp_config'', ''saml_used_assertions'', ');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.saml_idps TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.saml_sp_config TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.saml_used_assertions TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['saml_guarded()', 'saml_sp_json()', 'admin_set_saml_sp(text,text,boolean,text,integer)',
      'saml_cert_sha256(text)', 'saml_idps_json()', 'saml_idps_public_json()',
      'saml_idp_save(uuid,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,integer,text[])',
      'saml_idp_delete(uuid,text)', 'saml_idp_for_issuer(text)', 'saml_idp_login_json(uuid)', 'saml_assertion_seen(uuid,text,timestamptz)',
      'saml_local_blocked(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION saml_sp_json(), saml_idps_json(), saml_idps_public_json(), saml_idp_for_issuer(text),
      saml_idp_login_json(uuid),
      saml_assertion_seen(uuid, text, timestamptz), saml_link_user(uuid, text, text, text, boolean),
      saml_local_blocked(uuid), admin_set_saml_sp(text, text, boolean, text, integer),
      saml_idp_save(uuid, text, text, text, text, text, text, text, text, text, boolean, boolean, boolean, text, integer, text[]), admin_allow_saml_link(uuid, boolean, text),
      saml_idp_delete(uuid, text) TO pmis_app;
  END IF;
END $$;

-- The two functions that WRITE users (saml_link_user links or JIT-provisions the account, admin_allow_saml_link sets
-- users.saml_link_allowed) are owned by pmis_identity_owner instead: the a_idm_backstop trigger on users (008) refuses
-- identity-column writes from anyone else (032 and 090 set the precedent for identity-writing feature functions).
-- pmis_identity_owner already holds users and audit_log rights from 008; it still needs to READ saml_idps for the
-- domain and enabled checks of saml_link_user.
GRANT SELECT ON public.saml_idps TO pmis_identity_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['saml_link_user(uuid,text,text,text,boolean)', 'admin_allow_saml_link(uuid,boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('saml_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'saml', 'tables', jsonb_build_array('saml_idps', 'saml_sp_config', 'saml_used_assertions')),
        'FT-03: SAML 2.0 single sign-on (migration 4264).');
