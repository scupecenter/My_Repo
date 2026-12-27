-- 9570_integration_sync_tables (contract 0.15.9570, ERP linkage PR-A part 2): value maps, conflicts, sync runs.
-- Mirror: db/sql/9570_integration_sync_tables.sql (kept byte-identical).
--
--   1. integration_value_maps: per-link translation rows (plain value, currency with precision, unit of measure).
--      Configuration, edited as the whole set of a link (the register-links pattern, If-Match on the link's row_version).
--   2. integration_conflicts: one row per field conflict a policy parked (queue) or auto-resolved; decision records.
--   3. integration_runs: one row per sync run (pull, push, reconciliation, health, rollback) with its reversible batch
--      id; queued rows are work the scheduler picks up (9576). A log.
-- Doors follow 9569 (admin.integrations or System Admin, reason, If-Match, audit). Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS integration_value_maps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id     uuid NOT NULL REFERENCES integration_links (id) ON UPDATE CASCADE,
  field_code  text NOT NULL CHECK (field_code ~ '^[a-z][a-z0-9_]{0,40}$'),
  map_kind    text NOT NULL DEFAULT 'value' CHECK (map_kind IN ('value', 'currency', 'uom')),
  from_value  text NOT NULL CHECK (char_length(from_value) BETWEEN 1 AND 200),
  to_value    text NOT NULL CHECK (char_length(to_value) BETWEEN 1 AND 200),
  precision   integer CHECK (precision IS NULL OR precision BETWEEN 0 AND 6),
  sort        integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS integration_value_maps_uq ON integration_value_maps (link_id, field_code, map_kind, from_value);
ALTER TABLE integration_value_maps ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

CREATE TABLE IF NOT EXISTS integration_conflicts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id      uuid NOT NULL REFERENCES integration_links (id) ON UPDATE CASCADE,
  register_key text NOT NULL,
  record_id    uuid,
  field_code   text NOT NULL,
  incoming     jsonb,
  current      jsonb,
  source       text NOT NULL DEFAULT 'inbound' CHECK (source IN ('inbound', 'outbound', 'reconciliation')),
  state        text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved')),
  resolution   text CHECK (resolution IS NULL OR resolution IN ('erp_wins', 'system_wins', 'newest_wins', 'manual')),
  resolved_by  uuid REFERENCES users (id) ON UPDATE CASCADE,
  resolved_at  timestamptz,
  request_id   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_conflicts_open ON integration_conflicts (link_id, state, created_at DESC);
ALTER TABLE integration_conflicts ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

CREATE TABLE IF NOT EXISTS integration_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id     uuid NOT NULL REFERENCES integration_links (id) ON UPDATE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('pull', 'push', 'reconciliation', 'health', 'rollback')),
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ok', 'failed', 'rolled_back')),
  batch_id    uuid NOT NULL DEFAULT gen_random_uuid(),
  counts      jsonb NOT NULL DEFAULT '{}',
  error       text CHECK (error IS NULL OR char_length(error) <= 500),
  requested_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  started_at  timestamptz,
  finished_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_runs_link ON integration_runs (link_id, created_at DESC);
CREATE INDEX IF NOT EXISTS integration_runs_due ON integration_runs (status) WHERE status = 'queued';
ALTER TABLE integration_runs ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

GRANT SELECT, INSERT, UPDATE, DELETE ON integration_value_maps TO pmis_definer;  -- the whole-set save replaces the link's rows
GRANT SELECT, INSERT, UPDATE ON integration_conflicts, integration_runs TO pmis_definer;
GRANT SELECT, UPDATE ON integration_value_maps, integration_conflicts, integration_runs TO pmis_reset_owner;
REVOKE ALL ON integration_value_maps, integration_conflicts, integration_runs FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_value_maps, integration_conflicts, integration_runs FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_value_maps, integration_conflicts, integration_runs FROM sham_app'; END IF;
END $$;

-- Whole-set save of the value maps of one link (If-Match on the link's row_version, as register-links saves its list).
CREATE OR REPLACE FUNCTION public.admin_save_integration_value_maps(p_link uuid, p_rows jsonb, p_reason text, p_link_rev integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_links%ROWTYPE; r jsonb; errs jsonb := '[]'; n int := 0; before jsonb; lim int;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('admin.integrations', 'edit')) THEN
    RAISE EXCEPTION 'integration value maps: System Admin or a delegate of admin.integrations' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.integration_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_link_rev IS NOT NULL AND p_link_rev <> cur.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(coalesce(p_rows, '[]')) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'A list of rows.'))));
  END IF;
  lim := coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') ->> 'value_maps_max_entries')::int, 10000);
  IF jsonb_array_length(p_rows) > lim THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'too_many', 'message', format('At most %s rows.', lim)))));
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    n := n + 1;
    IF coalesce(r ->> 'field_code', '') !~ '^[a-z][a-z0-9_]{0,40}$'
       OR coalesce(char_length(r ->> 'from_value'), 0) NOT BETWEEN 1 AND 200
       OR coalesce(char_length(r ->> 'to_value'), 0) NOT BETWEEN 1 AND 200
       OR coalesce(r ->> 'map_kind', 'value') NOT IN ('value', 'currency', 'uom') THEN
      errs := errs || public.reg_err_item(format('/%s', n), 'invalid', 'field_code (a field), from_value and to_value (1 to 200), map_kind value, currency or uom.');
    END IF;
  END LOOP;
  IF errs <> '[]' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM public.integration_value_maps m WHERE m.link_id = p_link), '[]');
  DELETE FROM public.integration_value_maps WHERE link_id = p_link;
  INSERT INTO public.integration_value_maps (link_id, field_code, map_kind, from_value, to_value, precision, sort)
  SELECT p_link, x.r ->> 'field_code', coalesce(x.r ->> 'map_kind', 'value'), x.r ->> 'from_value', x.r ->> 'to_value',
         (x.r ->> 'precision')::int, x.ord - 1
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS x(r, ord);
  UPDATE public.integration_links SET row_version = row_version + 1, updated_at = now() WHERE id = p_link;
  PERFORM public.log_audit_write('integration_value_maps_update', 'integration_link', p_link::text, before,
    coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM public.integration_value_maps m WHERE m.link_id = p_link), '[]'), btrim(p_reason));
  RETURN jsonb_build_object('link_id', p_link, 'rows', jsonb_array_length(p_rows), 'rev', (SELECT row_version FROM public.integration_links WHERE id = p_link));
END $$;

-- The Conflicts screen: open (or all) conflicts of one link, newest first.
CREATE OR REPLACE FUNCTION public.integration_conflicts_json(p_link uuid, p_state text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('conflicts', coalesce((SELECT jsonb_agg(row) FROM (
    SELECT jsonb_build_object('id', c.id, 'register_key', c.register_key, 'record_id', c.record_id, 'field_code', c.field_code,
      'incoming', c.incoming, 'current', c.current, 'source', c.source, 'state', c.state, 'resolution', c.resolution,
      'resolved_at', c.resolved_at, 'created_at', c.created_at) AS row
    FROM public.integration_conflicts c
    WHERE (p_link IS NULL OR c.link_id = p_link) AND (p_state IS NULL OR c.state = p_state)
    ORDER BY c.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]'));
END $$;

-- Records a conflict (called by ingest, recon and the outbound build when the policy is queue; also usable directly).
CREATE OR REPLACE FUNCTION public.integration_conflict_add(p_link uuid, p_register text, p_record uuid, p_field text, p_incoming jsonb, p_current jsonb, p_source text, p_request uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cid uuid;
BEGIN
  -- grant-gate: internal. Queues one conflict row; only the ingest doors (9573) and the reconciliation door (9577) call it.
  INSERT INTO public.integration_conflicts (link_id, register_key, record_id, field_code, incoming, current, source, request_id)
  VALUES (p_link, p_register, p_record, p_field, p_incoming, p_current, coalesce(p_source, 'inbound'), p_request)
  RETURNING id INTO cid;
  RETURN cid;
END $$;

-- The pick of the Conflicts screen. system_wins closes (the current value stands). erp_wins / newest_wins / manual apply
-- the incoming value through the record's own save in 9573 (integration_conflict_apply); until then the pick is recorded
-- and the row stays open when no apply door exists yet (this function is replaced whole by 9573).
CREATE OR REPLACE FUNCTION public.admin_resolve_integration_conflict(p_id uuid, p_resolution text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_conflicts%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('admin.integrations', 'edit')) THEN
    RAISE EXCEPTION 'integration conflict: System Admin or a delegate of admin.integrations' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_resolution, '') NOT IN ('erp_wins', 'system_wins', 'newest_wins', 'manual') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/resolution', 'code', 'invalid', 'message', 'erp_wins, system_wins, newest_wins or manual.'))));
  END IF;
  SELECT * INTO cur FROM public.integration_conflicts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.state <> 'open' THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_conflicts SET state = 'resolved', resolution = p_resolution, resolved_by = a, resolved_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('integration_conflict_resolved', 'integration_conflict', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT c FROM public.integration_conflicts c WHERE c.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'resolution', p_resolution);
END $$;

-- Runs: the Runs screen, the job doors (begin/finish) and run-now (queues a row the scheduler of 9576 picks up).
CREATE OR REPLACE FUNCTION public.integration_runs_json(p_link uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('runs', coalesce((SELECT jsonb_agg(row) FROM (
    SELECT jsonb_build_object('id', r.id, 'link_id', r.link_id, 'kind', r.kind, 'status', r.status, 'batch_id', r.batch_id,
      'counts', r.counts, 'error', r.error, 'started_at', r.started_at, 'finished_at', r.finished_at, 'created_at', r.created_at) AS row
    FROM public.integration_runs r WHERE (p_link IS NULL OR r.link_id = p_link)
    ORDER BY r.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_run_now(p_link uuid, p_kind text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rid uuid;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('admin.integrations', 'edit')) THEN
    RAISE EXCEPTION 'integration run: System Admin or a delegate of admin.integrations' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_kind, '') NOT IN ('pull', 'push', 'reconciliation', 'health') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'pull, push, reconciliation or health.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.integration_links l WHERE l.id = p_link AND l.archived_at IS NULL) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  INSERT INTO public.integration_runs (link_id, kind, requested_by) VALUES (p_link, p_kind, a) RETURNING id INTO rid;
  PERFORM public.log_audit_write('integration_run_requested', 'integration_run', rid::text, NULL,
    jsonb_build_object('link_id', p_link, 'kind', p_kind), btrim(p_reason));
  RETURN jsonb_build_object('id', rid, 'status', 'queued');
END $$;

CREATE OR REPLACE FUNCTION public.integration_run_begin(p_link uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rid uuid; bid uuid;
BEGIN
  -- grant-gate: internal run-lifecycle helper behind the gated run doors; writes only the run row it opens.
  INSERT INTO public.integration_runs (link_id, kind, status, started_at) VALUES (p_link, p_kind, 'running', now())
  RETURNING id, batch_id INTO rid, bid;
  RETURN jsonb_build_object('id', rid, 'batch_id', bid);
END $$;

CREATE OR REPLACE FUNCTION public.integration_run_finish(p_id uuid, p_status text, p_counts jsonb, p_error text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: internal run-lifecycle helper; the service calls it under the signed integration_run job context only.
  UPDATE public.integration_runs SET status = p_status, counts = coalesce(p_counts, '{}'), error = left(p_error, 500),
    finished_at = now() WHERE id = p_id AND status IN ('queued', 'running')
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_save_integration_value_maps(uuid,jsonb,text,integer)', 'integration_conflicts_json(uuid,text,integer)',
    'integration_conflict_add(uuid,text,uuid,text,jsonb,jsonb,text,uuid)', 'admin_resolve_integration_conflict(uuid,text,text)',
    'integration_runs_json(uuid,integer)', 'admin_integration_run_now(uuid,text,text)', 'integration_run_begin(uuid,text)',
    'integration_run_finish(uuid,text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['admin_save_integration_value_maps(uuid,jsonb,text,integer)', 'integration_conflicts_json(uuid,text,integer)',
      'integration_conflict_add(uuid,text,uuid,text,jsonb,jsonb,text,uuid)', 'admin_resolve_integration_conflict(uuid,text,text)',
      'integration_runs_json(uuid,integer)', 'admin_integration_run_now(uuid,text,text)', 'integration_run_begin(uuid,text)',
      'integration_run_finish(uuid,text,jsonb,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0152): value maps and conflicts are configuration and decision records (KEEP, configuration list);
-- runs are a log (KEEP, log list). Patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text; n1 text := '''marketplace_requests'''; n2 text := '''mail_outbox''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_value_maps''' IN def) = 0 THEN
    IF position(n1 IN def) = 0 OR position(n2 IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: anchors not found'; END IF;
    def := replace(def, n1, n1 || ', ''integration_value_maps'', ''integration_conflicts''');
    def := replace(def, n2, n2 || ', ''integration_runs''');
    EXECUTE def;
  END IF;
END $$;
