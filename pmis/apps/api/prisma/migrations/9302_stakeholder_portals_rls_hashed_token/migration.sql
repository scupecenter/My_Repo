-- 9302_stakeholder_portals_rls_hashed_token (review point(s) of PR #3100): row-level security on the tables of 4257_stakeholder_portals.
-- Mirror: db/sql/9302_stakeholder_portals_rls_hashed_token.sql (kept byte-identical to prisma/migrations/9302_stakeholder_portals_rls_hashed_token/migration.sql).
-- Depends on 4257_stakeholder_portals (the tables). stakeholder_portals is closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE stakeholder_portals ENABLE ROW LEVEL SECURITY;
ALTER TABLE stakeholder_portals FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.stakeholder_portals FROM pmis_app;
  END IF;
END $$;

-- V2-16: the link token is stored as its SHA-256 only. The 32-character token is random (192 bits), so an unsalted hash is enough; the link
-- already handed out stays valid because its hash is computed from the stored plaintext here, once, and the plaintext is then erased.
ALTER TABLE stakeholder_portals ADD COLUMN IF NOT EXISTS token_hash text;
UPDATE stakeholder_portals SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') WHERE token_hash IS NULL AND token IS NOT NULL;
UPDATE stakeholder_portals SET token = NULL WHERE token IS NOT NULL;
ALTER TABLE stakeholder_portals ALTER COLUMN token DROP NOT NULL;
ALTER TABLE stakeholder_portals ALTER COLUMN token_hash SET NOT NULL;
ALTER TABLE stakeholder_portals DROP CONSTRAINT IF EXISTS stakeholder_portals_token_hash_ck;
ALTER TABLE stakeholder_portals ADD CONSTRAINT stakeholder_portals_token_hash_ck CHECK (token_hash ~ '^[0-9a-f]{64}$' AND token IS NULL);
CREATE UNIQUE INDEX IF NOT EXISTS stakeholder_portals_token_hash_key ON stakeholder_portals (token_hash);
COMMENT ON COLUMN stakeholder_portals.token IS '9302: always empty; the link token is shown once at creation and only token_hash is stored.';

-- The record as JSON: the plaintext token is no longer in the row, so the with-token flag adds nothing (the creator gets it from the create door).
CREATE OR REPLACE FUNCTION stakeholder_portal_json(p stakeholder_portals, p_with_token boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'label', p.label, 'region_id', p.region_id, 'site_ids', p.site_ids,
    'register_keys', p.register_keys, 'include_tasks', p.include_tasks, 'include_documents', p.include_documents,
    'expires_at', p.expires_at, 'revoked_at', p.revoked_at, 'open_count', p.open_count,
    'last_opened_at', p.last_opened_at, 'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version)
$$;

-- Lookup by hash. Same validity as before (revoked or expired = gone).
CREATE OR REPLACE FUNCTION stakeholder_portal_open(p_token text)
RETURNS stakeholder_portals LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM stakeholder_portals
  WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
$$;

-- Create: stores the hash, returns the plaintext token once (from the request, never read back from the table).
CREATE OR REPLACE FUNCTION stakeholder_portal_create(p_json jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_region integer := (p_json->>'region_id')::integer;
  v_sites uuid[] := COALESCE(ARRAY(SELECT jsonb_array_elements_text(p_json->'site_ids'))::uuid[], '{}');
  v_keys text[] := COALESCE(ARRAY(SELECT jsonb_array_elements_text(p_json->'register_keys'))::text[], '{}');
  v_expires timestamptz := NULLIF(p_json->>'expires_at', '')::timestamptz;
  v_regs integer[];
  v_bad integer;
  v_row stakeholder_portals;
BEGIN
  IF coalesce(length(p_json->>'token'), 0) < 20 THEN RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/token","code":"invalid","message":"The token is too short."}]}'; END IF;
  PERFORM calc_require_reason(p_reason);
  v_regs := wf_actor_regions('sites', 'edit');
  IF v_regs IS NOT NULL AND NOT (v_region = ANY(v_regs)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The region is outside the caller''s scope.'));
  END IF;
  IF v_expires IS NOT NULL AND v_expires <= now() THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/expires_at","code":"invalid","message":"The expiry must be in the future."}]}';
  END IF;
  SELECT count(*) INTO v_bad FROM sites s WHERE s.id = ANY(v_sites) AND s.region_id <> v_region;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/site_ids","code":"invalid","message":"Every site must belong to the portal''s region."}]}';
  END IF;
  SELECT count(*) INTO v_bad FROM sites s WHERE s.id = ANY(v_sites);
  IF v_bad <> cardinality(v_sites) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/site_ids","code":"invalid","message":"A site id is unknown."}]}';
  END IF;
  SELECT count(*) INTO v_bad FROM unnest(v_keys) k WHERE NOT EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = k);
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/register_keys","code":"invalid","message":"A register key is unknown."}]}';
  END IF;
  INSERT INTO stakeholder_portals (token_hash, label, region_id, site_ids, register_keys, include_tasks, include_documents, expires_at, created_by)
  VALUES (encode(sha256(convert_to(p_json->>'token', 'UTF8')), 'hex'), NULLIF(trim(p_json->>'label'), ''), v_region, v_sites, v_keys,
    COALESCE((p_json->>'include_tasks')::boolean, true), COALESCE((p_json->>'include_documents')::boolean, true),
    v_expires, app_actor())
  RETURNING * INTO v_row;
  INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after, reason)
  VALUES (app_actor(), 'stakeholder_portal_created', 'stakeholder_portal', v_row.id,
    jsonb_build_object('label', v_row.label, 'region_id', v_row.region_id), p_reason);
  RETURN stakeholder_portal_json(v_row, false) || jsonb_build_object('token', p_json->>'token');
END;
$$;

GRANT EXECUTE ON FUNCTION stakeholder_portal_create(jsonb, text) TO pmis_definer, pmis_app;
