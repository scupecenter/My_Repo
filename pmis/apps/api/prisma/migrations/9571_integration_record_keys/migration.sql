-- 9571_integration_record_keys (contract 0.15.9571, ERP linkage PR-A part 3): external record keys, field provenance,
-- and the ERP columns of the register-links catalogue.
-- Mirror: db/sql/9571_integration_record_keys.sql (kept byte-identical).
--
--   1. integration_record_refs: the stable external identifier of a record per link (a record may serve several links):
--      unique per (link, register, external_ref) and per (record, link). Mixed in the reset: a row goes with its record.
--   2. integration_field_provenance: which source wrote which field of a record (field to source + request id), written
--      by ingest and sync runs when the link's provenance switch is on. Mixed in the reset, with its record.
--   3. register_links gains link_type, erp_entity, erp_relation, direction, integrity_mode, resolve_external (defaults
--      null / both / report / false = today's behavior; edited through the existing register-links door).
-- Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS integration_record_refs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id   uuid NOT NULL REFERENCES register_records (id) ON UPDATE CASCADE ON DELETE CASCADE,
  register_key text NOT NULL,
  link_id     uuid NOT NULL REFERENCES integration_links (id) ON UPDATE CASCADE,
  external_ref text NOT NULL CHECK (char_length(external_ref) BETWEEN 1 AND 200),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS integration_record_refs_uq ON integration_record_refs (link_id, register_key, external_ref);
CREATE UNIQUE INDEX IF NOT EXISTS integration_record_refs_rec ON integration_record_refs (record_id, link_id);
ALTER TABLE integration_record_refs ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

CREATE TABLE IF NOT EXISTS integration_field_provenance (
  record_id  uuid NOT NULL REFERENCES register_records (id) ON UPDATE CASCADE ON DELETE CASCADE,
  field_code text NOT NULL,
  source     text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 120),
  request_id uuid,
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (record_id, field_code)
);
ALTER TABLE integration_field_provenance ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS link_type text CHECK (link_type IS NULL OR link_type IN ('one_many', 'many_one', 'parent_child'));
ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS erp_entity text CHECK (erp_entity IS NULL OR char_length(erp_entity) BETWEEN 1 AND 120);
ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS erp_relation text CHECK (erp_relation IS NULL OR char_length(erp_relation) BETWEEN 1 AND 120);
ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS direction text NOT NULL DEFAULT 'both' CHECK (direction IN ('in', 'out', 'both'));
ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS integrity_mode text NOT NULL DEFAULT 'report' CHECK (integrity_mode IN ('report', 'refuse'));
ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS resolve_external boolean NOT NULL DEFAULT false;

GRANT SELECT, INSERT, UPDATE ON integration_record_refs, integration_field_provenance TO pmis_definer;
GRANT SELECT, UPDATE, DELETE ON integration_record_refs, integration_field_provenance TO pmis_reset_owner;
REVOKE ALL ON integration_record_refs, integration_field_provenance FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_record_refs, integration_field_provenance FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_record_refs, integration_field_provenance FROM sham_app'; END IF;
END $$;

-- The match-mode lookup of ingest: the record of this register and external ref under this link, or null.
CREATE OR REPLACE FUNCTION public.integration_record_ref_find(p_link uuid, p_register text, p_ref text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.record_id FROM public.integration_record_refs r
  WHERE r.link_id = p_link AND r.register_key = p_register AND r.external_ref = p_ref
$$;

-- Stamp the external ref of a record under a link (ingest, after the record exists). One ref per (record, link).
CREATE OR REPLACE FUNCTION public.integration_record_ref_put(p_record uuid, p_register text, p_link uuid, p_ref text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: internal. Writes one record-ref mapping; only the ingest doors (9573) call it.
  IF p_ref IS NULL OR char_length(p_ref) NOT BETWEEN 1 AND 200 THEN RETURN; END IF;
  INSERT INTO public.integration_record_refs (record_id, register_key, link_id, external_ref)
  VALUES (p_record, p_register, p_link, p_ref)
  ON CONFLICT (record_id, link_id) DO UPDATE SET external_ref = EXCLUDED.external_ref;
END $$;

-- The refs of one register under one link (admin read, the Link editor's external-keys view).
CREATE OR REPLACE FUNCTION public.integration_record_refs_json(p_link uuid, p_register text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('refs', coalesce((SELECT jsonb_agg(row) FROM (
    SELECT jsonb_build_object('record_id', r.record_id, 'external_ref', r.external_ref, 'created_at', r.created_at) AS row
    FROM public.integration_record_refs r
    WHERE (p_link IS NULL OR r.link_id = p_link) AND (p_register IS NULL OR r.register_key = p_register)
    ORDER BY r.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]'));
END $$;

-- Provenance: written by ingest and runs while the link's provenance switch is on; read is admin-gated at the door,
-- and the record badge of PR-B reads it through the API after the API's own register-rights check.
CREATE OR REPLACE FUNCTION public.integration_provenance_write(p_record uuid, p_field text, p_source text, p_request uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: internal. Writes one provenance row; only the ingest doors (9573) call it.
  INSERT INTO public.integration_field_provenance (record_id, field_code, source, request_id)
  VALUES (p_record, p_field, left(p_source, 120), p_request)
  ON CONFLICT (record_id, field_code) DO UPDATE SET source = EXCLUDED.source, request_id = EXCLUDED.request_id, at = now()
$$;

CREATE OR REPLACE FUNCTION public.integration_provenance_json(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('fields', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'field_code', p.field_code, 'source', p.source, 'request_id', p.request_id, 'at', p.at) ORDER BY p.field_code)
    FROM public.integration_field_provenance p WHERE p.record_id = p_record), '[]'));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_record_ref_find(uuid,text,text)', 'integration_record_ref_put(uuid,text,uuid,text)',
    'integration_record_refs_json(uuid,text,integer)', 'integration_provenance_write(uuid,text,text,uuid)', 'integration_provenance_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_record_ref_find(uuid,text,text)', 'integration_record_ref_put(uuid,text,uuid,text)',
      'integration_record_refs_json(uuid,text,integer)', 'integration_provenance_write(uuid,text,text,uuid)', 'integration_provenance_json(uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0152): both tables are MIXED - a row goes with the part of its record (the register_records pattern).
-- Two patches in place (0361 pattern): the mixed tuples and the delete order (children before register_records).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_record_refs''' IN def) = 0 THEN
    IF position('(''team_scope_checks''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: team_scope_checks tuple anchor was not found'; END IF;
    def := replace(def, '(''team_scope_checks''',
      '(''integration_record_refs'', ''mixed'', ''*'', ''(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)''), (''integration_field_provenance'', ''mixed'', ''*'', ''(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)''), (''team_scope_checks''');
    EXECUTE def;
  END IF;
END $$;

-- The delete order lives in the ord array of data_reset_core (0152), not in data_reset_plan. Patched on the stored function text
-- (3822 pattern): only the overload that carries the table list is edited, and the guard raises only when no overload has the anchor.
-- The pair is inserted BEFORE register_record_locks so the 'register_record_locks', 'register_records' anchor that
-- migration 9613 (PMO finance) patches later in a fresh-install run stays intact; children still delete before records.
DO $$
DECLARE r record; def text; marker text := '''register_record_locks'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''integration_record_refs''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''integration_record_refs'', ''integration_field_provenance'', ''register_record_locks'',');
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the register_record_locks delete-order anchor was not found'; END IF;
END $$;
