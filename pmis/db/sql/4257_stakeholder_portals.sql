-- FT-07 (4257): stakeholder portals. A read-only, account-free portal for a client or stakeholder:
-- a curated view (register counts, open tasks, document slots) over one region or a chosen set of sites,
-- opened by a 32-character token link that expires and can be revoked. Slice 1 is counts and progress only:
-- no record contents ride the portal (row-level register/task views are the follow-up once a portal actor exists).
-- The table is closed to the app role; every read and write goes through a definer door, like the dashboard share links (0561).
CREATE TABLE stakeholder_portals (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token              TEXT NOT NULL UNIQUE,
  label              TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
  region_id          INTEGER NOT NULL,
  site_ids           UUID[] NOT NULL DEFAULT '{}',
  register_keys      TEXT[] NOT NULL DEFAULT '{}',
  include_tasks      BOOLEAN NOT NULL DEFAULT true,
  include_documents  BOOLEAN NOT NULL DEFAULT true,
  expires_at         TIMESTAMPTZ,
  revoked_at         TIMESTAMPTZ,
  created_by         UUID NOT NULL,
  open_count         INTEGER NOT NULL DEFAULT 0 CHECK (open_count >= 0),
  last_opened_at     TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  version            INTEGER NOT NULL DEFAULT 1,
  CHECK (expires_at IS NULL OR expires_at > created_at)
);
CREATE INDEX stakeholder_portals_region_idx ON stakeholder_portals (region_id);
CREATE INDEX stakeholder_portals_created_by_idx ON stakeholder_portals (created_by);

CREATE OR REPLACE FUNCTION stakeholder_portal_json(p stakeholder_portals, p_with_token boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'label', p.label, 'region_id', p.region_id, 'site_ids', p.site_ids,
    'register_keys', p.register_keys, 'include_tasks', p.include_tasks, 'include_documents', p.include_documents,
    'expires_at', p.expires_at, 'revoked_at', p.revoked_at, 'open_count', p.open_count,
    'last_opened_at', p.last_opened_at, 'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version)
    || CASE WHEN p_with_token THEN jsonb_build_object('token', p.token) ELSE '{}'::jsonb END
$$;

-- The portal itself: validity is the same in both public doors (revoked or expired = gone, 410).
CREATE OR REPLACE FUNCTION stakeholder_portal_open(p_token text)
RETURNS stakeholder_portals LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM stakeholder_portals
  WHERE token = p_token AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
$$;

-- POST /stakeholder-portals: a portal is a curated view of data the creator can already see, so creating one needs
-- the sites edit right in the region. Site ids must all belong to the region; register keys must exist.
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
  INSERT INTO stakeholder_portals (token, label, region_id, site_ids, register_keys, include_tasks, include_documents, expires_at, created_by)
  VALUES (p_json->>'token', NULLIF(trim(p_json->>'label'), ''), v_region, v_sites, v_keys,
    COALESCE((p_json->>'include_tasks')::boolean, true), COALESCE((p_json->>'include_documents')::boolean, true),
    v_expires, app_actor())
  RETURNING * INTO v_row;
  INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after, reason)
  VALUES (app_actor(), 'stakeholder_portal_created', 'stakeholder_portal', v_row.id,
    jsonb_build_object('label', v_row.label, 'region_id', v_row.region_id), p_reason);
  RETURN stakeholder_portal_json(v_row, true);
END;
$$;

-- GET /stakeholder-portals: the caller's own portals; a System Admin sees every one.
CREATE OR REPLACE FUNCTION stakeholder_portals_list()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(stakeholder_portal_json(p, false) ORDER BY p.created_at DESC), '[]'::jsonb)
  FROM stakeholder_portals p
  WHERE p.created_by = app_actor() OR app_actor_is_admin('sites', 'view')
$$;

-- POST /stakeholder-portals/:id/revoke: the creator or a System Admin; a second revoke is a conflict.
CREATE OR REPLACE FUNCTION stakeholder_portal_revoke(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row stakeholder_portals;
BEGIN
  PERFORM calc_require_reason(p_reason);
  SELECT * INTO v_row FROM stakeholder_portals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  IF v_row.created_by <> app_actor() AND NOT app_actor_is_admin('sites', 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the creator or a System Admin revokes a portal.'));
  END IF;
  IF v_row.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'wf:conflict:{"detail":"The portal is already revoked."}'; END IF;
  UPDATE stakeholder_portals SET revoked_at = now(), updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO v_row;
  INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after, reason)
  VALUES (app_actor(), 'stakeholder_portal_revoked', 'stakeholder_portal', p_id,
    jsonb_build_object('label', v_row.label, 'region_id', v_row.region_id, 'revoked', true), p_reason);
  RETURN stakeholder_portal_json(v_row, false);
END;
$$;

-- GET /public/portals/:token (no session): the envelope of the portal; counts the open and audits it.
CREATE OR REPLACE FUNCTION stakeholder_portal_resolve(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row stakeholder_portals;
BEGIN
  SELECT * INTO v_row FROM stakeholder_portal_open(p_token);
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:gone:{"detail":"The portal link is expired or revoked."}'; END IF;
  UPDATE stakeholder_portals SET open_count = open_count + 1, last_opened_at = now() WHERE id = v_row.id RETURNING * INTO v_row;
  INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after)
  VALUES (NULL, 'stakeholder_portal_opened', 'stakeholder_portal', v_row.id, jsonb_build_object('label', v_row.label));
  RETURN stakeholder_portal_json(v_row, false);
END;
$$;

-- GET /public/portals/:token/snapshot (no session): the curated view. Counts and progress only — no record contents.
CREATE OR REPLACE FUNCTION stakeholder_portal_snapshot(p_token text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row stakeholder_portals;
  v_sites uuid[];
BEGIN
  SELECT * INTO v_row FROM stakeholder_portal_open(p_token);
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:gone:{"detail":"The portal link is expired or revoked."}'; END IF;
  SELECT COALESCE(array_agg(id), '{}') INTO v_sites FROM sites
  WHERE region_id = v_row.region_id AND (cardinality(v_row.site_ids) = 0 OR id = ANY(v_row.site_ids));
  RETURN jsonb_build_object(
    'portal', stakeholder_portal_json(v_row, false),
    'sites', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'site_id', s.id, 'site_code', s.site_code, 'name', s.name,
        'tasks_total', (SELECT count(*) FROM task_instances t WHERE t.site_id = s.id),
        'tasks_open', (SELECT count(*) FROM task_instances t WHERE t.site_id = s.id AND t.state IN ('open', 'entry', 'in_review', 'in_approval')),
        'tasks_approved', (SELECT count(*) FROM task_instances t WHERE t.site_id = s.id AND t.state = 'approved'))
        ORDER BY s.site_code)
      FROM sites s WHERE s.id = ANY(v_sites)), '[]'::jsonb),
    'open_tasks', CASE WHEN v_row.include_tasks THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'task_id', x.task_id, 'site_code', x.site_code, 'task', x.task, 'state', x.state, 'due_date', x.due_date)
        ORDER BY x.due_date NULLS LAST, x.site_code)
      FROM (SELECT t.id AS task_id, s.site_code, d.name_en AS task, t.state, t.due_date
        FROM task_instances t JOIN sites s ON s.id = t.site_id JOIN task_definitions d ON d.id = t.task_def_id
        WHERE t.site_id = ANY(v_sites) AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
        ORDER BY t.due_date NULLS LAST, s.site_code LIMIT 50) x), '[]'::jsonb) ELSE '[]'::jsonb END,
    'documents', CASE WHEN v_row.include_documents THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'doc_type_code', dt.code, 'name_en', dt.name_en, 'slots', count(DISTINCT sl.id),
        'missing', count(DISTINCT sl.id) FILTER (WHERE sl.status = 'missing'),
        'files', count(f.id))
        ORDER BY dt.code)
      FROM document_slots sl JOIN document_types dt ON dt.id = sl.doc_type_id LEFT JOIN document_files f ON f.slot_id = sl.id
      WHERE sl.site_id = ANY(v_sites) GROUP BY dt.code, dt.name_en), '[]'::jsonb) ELSE '[]'::jsonb END,
    'registers', COALESCE((SELECT jsonb_agg(jsonb_build_object('register_key', r.register_key, 'records', count(*)) ORDER BY r.register_key)
      FROM register_records r
      WHERE r.is_current AND r.state <> 'voided' AND r.site_id = ANY(v_sites)
        AND (cardinality(v_row.register_keys) = 0 OR r.register_key = ANY(v_row.register_keys))
      GROUP BY r.register_key), '[]'::jsonb));
END;
$$;

-- The portal rows survive a data reset: a link that was handed out stays valid (the KEEP rule, like share links).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('stakeholder_portals' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''stakeholder_portals'', ');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.stakeholder_portals TO pmis_reset_owner;

ALTER TABLE stakeholder_portals OWNER TO pmis_definer;
REVOKE ALL ON stakeholder_portals FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON stakeholder_portals TO pmis_definer;
ALTER FUNCTION stakeholder_portal_json(stakeholder_portals, boolean) OWNER TO pmis_definer;
ALTER FUNCTION stakeholder_portal_open(text) OWNER TO pmis_definer;
ALTER FUNCTION stakeholder_portal_create(jsonb, text) OWNER TO pmis_definer;
ALTER FUNCTION stakeholder_portals_list() OWNER TO pmis_definer;
ALTER FUNCTION stakeholder_portal_revoke(uuid, text) OWNER TO pmis_definer;
ALTER FUNCTION stakeholder_portal_resolve(text) OWNER TO pmis_definer;
ALTER FUNCTION stakeholder_portal_snapshot(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION stakeholder_portal_json(stakeholder_portals, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION stakeholder_portal_open(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION stakeholder_portal_create(jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION stakeholder_portals_list() FROM PUBLIC;
REVOKE ALL ON FUNCTION stakeholder_portal_revoke(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION stakeholder_portal_resolve(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION stakeholder_portal_snapshot(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stakeholder_portal_json(stakeholder_portals, boolean) TO pmis_definer, pmis_app;
GRANT EXECUTE ON FUNCTION stakeholder_portal_open(text) TO pmis_definer;
GRANT EXECUTE ON FUNCTION stakeholder_portal_create(jsonb, text) TO pmis_definer, pmis_app;
GRANT EXECUTE ON FUNCTION stakeholder_portals_list() TO pmis_definer, pmis_app;
GRANT EXECUTE ON FUNCTION stakeholder_portal_revoke(uuid, text) TO pmis_definer, pmis_app;
GRANT EXECUTE ON FUNCTION stakeholder_portal_resolve(text) TO pmis_definer, pmis_app;
GRANT EXECUTE ON FUNCTION stakeholder_portal_snapshot(text) TO pmis_definer, pmis_app;
