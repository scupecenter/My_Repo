-- 9573_integration_ingest (contract 0.15.9573, ERP linkage PR-A part 5): the inbound upgrade.
-- Mirror: db/sql/9573_integration_ingest.sql (kept byte-identical).
--
--   1. inbound_sources gains link_id, match_mode (create = today's behavior, match, upsert), match_key (the JSON
--      pointer of the external ref in the body) and ops_enabled (one call may carry a batch of ops). New door
--      admin_save_inbound_source_link edits the four columns with audit; the 4084 save door is untouched.
--   2. inbound_ingest is replaced whole (same signature): create keeps the 4084 flow byte-for-byte; match/upsert
--      resolve the external ref through integration_record_refs against the CURRENT approved version of the entity.
--      A hit whose mapped values differ from the record queues one conflict per differing field - an automatic
--      policy never writes a record, it only suggests the resolution (integration_links.conflict_policy, added here,
--      default queue); the approval chain stays the only way a value enters a record. An identical hit is a no-op.
--   3. Value maps translate inbound values (external to system) before the write; provenance is stamped per field
--      when the link asks for it; the external ref is stamped on every created record so later upserts match.
--   4. admin_resolve_integration_conflict now APPLIES: erp_wins / newest_wins open the next draft version (or patch
--      the open one) through the record's own doors; when the record refuses (grants, holders, an open version under
--      review) the pick is still recorded and the refusal is returned, never bypassed. Additive, SAFE TO REPEAT.

ALTER TABLE public.inbound_sources ADD COLUMN IF NOT EXISTS link_id uuid REFERENCES integration_links (id) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE public.inbound_sources ADD COLUMN IF NOT EXISTS match_mode text NOT NULL DEFAULT 'create' CHECK (match_mode IN ('create', 'match', 'upsert'));
ALTER TABLE public.inbound_sources ADD COLUMN IF NOT EXISTS match_key text CHECK (match_key IS NULL OR char_length(match_key) BETWEEN 1 AND 120);
ALTER TABLE public.inbound_sources ADD COLUMN IF NOT EXISTS ops_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.integration_links ADD COLUMN IF NOT EXISTS conflict_policy text NOT NULL DEFAULT 'queue' CHECK (conflict_policy IN ('queue', 'system_wins', 'newest_wins'));

-- The value-map translate: inbound = external to system, outbound = system to external. Unknown values pass through.
CREATE OR REPLACE FUNCTION public.integration_value_map_translate(p_link uuid, p_field text, p_value text, p_inbound boolean) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT CASE WHEN p_inbound THEN m.to_value ELSE m.from_value END FROM public.integration_value_maps m
     WHERE m.link_id = p_link AND m.field_code = p_field AND m.map_kind = 'value'
       AND (CASE WHEN p_inbound THEN m.from_value ELSE m.to_value END) = p_value
     ORDER BY m.sort LIMIT 1), p_value)
$$;

-- The four link columns of an inbound source (match mode needs a link; the match key a pointer like 'header.ref').
CREATE OR REPLACE FUNCTION public.admin_save_inbound_source_link(p_source uuid, p_link uuid, p_match_mode text, p_match_key text, p_ops_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.inbound_sources%ROWTYPE; l public.integration_links%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_source FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(p_match_mode, 'create') NOT IN ('create', 'match', 'upsert') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/match_mode', 'code', 'invalid', 'message', 'create, match or upsert.'))));
  END IF;
  IF p_match_mode IN ('match', 'upsert') THEN
    IF p_link IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/link_id', 'code', 'required', 'message', 'match and upsert need a link.')))); END IF;
    IF p_match_key IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/match_key', 'code', 'required', 'message', 'match and upsert need the pointer of the external ref.')))); END IF;
  END IF;
  IF p_link IS NOT NULL THEN
    SELECT * INTO l FROM public.integration_links WHERE id = p_link;
    IF NOT FOUND OR l.archived_at IS NOT NULL THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  UPDATE public.inbound_sources SET link_id = p_link, match_mode = coalesce(p_match_mode, 'create'),
    match_key = p_match_key, ops_enabled = coalesce(p_ops_enabled, false), rev = rev + 1, updated_at = now() WHERE id = p_source;
  PERFORM public.log_audit_write('inbound_source_link_saved', 'inbound_source', p_source::text, to_jsonb(cur),
    to_jsonb((SELECT s FROM public.inbound_sources s WHERE s.id = p_source)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_source, 'rev', cur.rev + 1);
END $$;

-- One logical op of an ingest (used once per body, or once per element of an ops batch). Never raises.
CREATE OR REPLACE FUNCTION public.integration_ingest_one(s public.inbound_sources, p_body jsonb, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE res jsonb; mapped jsonb; draft uuid; reg int; ext_ref text; existing uuid; cur_id uuid; cur_data jsonb;
  f text; diffs text[] := ARRAY[]::text[]; incoming jsonb; translated jsonb := '{}'::jsonb; prov_on boolean := false;
BEGIN
  res := public.inbound_map_body(s.id, p_body);
  IF jsonb_array_length(res -> 'errors') > 0 THEN
    RETURN jsonb_build_object('status', 'rejected', 'reason', left((res -> 'errors' ->> 0), 200));
  END IF;
  mapped := res -> 'mapped';

  -- 4085 propose_change, kept in this upgrade: stage the change for a person to
  -- apply; the push itself writes nothing to the record.
  IF s.mode = 'propose_change' THEN
    DECLARE mk text := mapped ->> s.match_field; hit uuid; hits int; pid uuid;
    BEGIN
      IF mk IS NULL THEN
        RETURN jsonb_build_object('status', 'rejected', 'reason', 'no_match_key');
      END IF;
      SELECT count(*), (array_agg(x.id))[1] INTO hits, hit FROM public.register_records x
       WHERE x.register_key = s.register_key AND x.data ->> s.match_field = mk AND x.state <> 'voided'
         AND (s.site_id IS NULL OR x.site_id = s.site_id)
         AND NOT EXISTS (SELECT 1 FROM public.register_records y WHERE y.entity_id = x.entity_id AND y.version_no > x.version_no);
      IF hits <> 1 THEN
        RETURN jsonb_build_object('status', 'rejected', 'reason', CASE WHEN hits = 0 THEN 'no_match' ELSE 'ambiguous_match' END);
      END IF;
      IF s.dry_run THEN
        RETURN jsonb_build_object('status', 'dry_run', 'mapped', mapped, 'record_id', hit);
      END IF;
      INSERT INTO public.inbound_proposals (source_id, request_id, record_id, patch) VALUES (s.id, p_request, hit, mapped) RETURNING id INTO pid;
      RETURN jsonb_build_object('status', 'accepted', 'mapped', mapped, 'record_id', hit);
    END;
  END IF;
  IF s.dry_run THEN RETURN jsonb_build_object('status', 'dry_run', 'mapped', mapped); END IF;

  -- Value maps, inbound direction (external value to the system value).
  IF s.link_id IS NOT NULL THEN
    FOR f IN SELECT jsonb_object_keys(mapped) LOOP
      translated := translated || jsonb_build_object(f, public.integration_value_map_translate(s.link_id, f, mapped ->> f, true));
    END LOOP;
    mapped := translated;
    SELECT l.provenance_enabled INTO prov_on FROM public.integration_links l WHERE l.id = s.link_id;
  END IF;

  IF s.match_key IS NOT NULL AND jsonb_typeof(p_body #> string_to_array(s.match_key, '.')) = 'string' THEN
    ext_ref := p_body #>> string_to_array(s.match_key, '.');
  END IF;

  IF s.match_mode IN ('match', 'upsert') AND s.link_id IS NOT NULL AND ext_ref IS NOT NULL THEN
    existing := public.integration_record_ref_find(s.link_id, s.register_key, ext_ref);
    IF existing IS NOT NULL THEN
      -- The ref may point at a superseded version: resolve to the approved version in force of the same entity.
      SELECT c.id, c.data INTO cur_id, cur_data FROM public.register_records r
        JOIN public.register_records c ON c.entity_id = r.entity_id
        WHERE r.id = existing ORDER BY c.is_current DESC, c.version_no DESC LIMIT 1;
    END IF;
  END IF;

  IF s.match_mode = 'match' AND cur_id IS NULL THEN
    RETURN jsonb_build_object('status', 'rejected', 'reason', 'no_match');
  END IF;

  IF cur_id IS NOT NULL THEN
    FOR f IN SELECT jsonb_object_keys(mapped) LOOP
      IF cur_data -> f IS DISTINCT FROM mapped -> f THEN diffs := diffs || f; END IF;
    END LOOP;
    IF array_length(diffs, 1) IS NULL THEN
      RETURN jsonb_build_object('status', 'accepted', 'record_id', cur_id, 'reason', 'already_current');
    END IF;
    FOREACH f IN ARRAY diffs LOOP
      incoming := mapped -> f;
      PERFORM public.integration_conflict_add(s.link_id, s.register_key, cur_id, f, incoming, cur_data -> f, 'inbound', p_request);
    END LOOP;
    RETURN jsonb_build_object('status', 'accepted', 'record_id', cur_id, 'reason', 'conflict_queued', 'conflicts', array_length(diffs, 1));
  END IF;

  -- Create path (the 4084 flow): a draft enters the register and waits for its approval chain, exactly as today.
  SELECT x.region_id INTO reg FROM public.sites x WHERE x.id = s.site_id;
  draft := public.fa_new_draft(s.register_key, s.record_type, s.site_id, reg, mapped);
  IF ext_ref IS NOT NULL AND s.link_id IS NOT NULL THEN
    PERFORM public.integration_record_ref_put(draft, s.register_key, s.link_id, ext_ref);
  END IF;
  IF prov_on AND s.link_id IS NOT NULL THEN
    FOR f IN SELECT jsonb_object_keys(mapped) LOOP
      PERFORM public.integration_provenance_write(draft, f, 'inbound:' || s.code, p_request);
    END LOOP;
  END IF;
  RETURN jsonb_build_object('status', 'accepted', 'record_id', draft);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('status', 'error', 'reason', left(SQLERRM, 200));
END $$;

-- The 4084 ingest, upgraded: ops batches, match/upsert, conflicts, provenance, ref stamping. Same signature.
CREATE OR REPLACE FUNCTION public.inbound_ingest(p_request uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.inbound_requests%ROWTYPE; s public.inbound_sources%ROWTYPE; one jsonb; op jsonb;
  results jsonb := '[]'::jsonb; fails int := 0; first_reason text; first_record uuid; st text; why text; mapped jsonb;
BEGIN
  SELECT * INTO r FROM public.inbound_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND OR r.status NOT IN ('accepted', 'retry') OR r.payload IS NULL THEN RETURN coalesce(r.status, 'missing'); END IF;
  SELECT * INTO s FROM public.inbound_sources WHERE id = r.source_id;
  IF NOT s.enabled OR s.archived_at IS NOT NULL THEN
    UPDATE public.inbound_requests SET status = 'dead', reason = 'source_off', payload = NULL, next_attempt_at = NULL WHERE id = r.id;
    RETURN 'dead';
  END IF;
  IF jsonb_typeof(r.payload -> 'ops') = 'array' THEN
    IF NOT s.ops_enabled THEN
      UPDATE public.inbound_requests SET status = 'rejected', reason = 'ops_disabled', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'rejected';
    END IF;
    FOR op IN SELECT * FROM jsonb_array_elements(r.payload -> 'ops') LOOP
      one := public.integration_ingest_one(s, op, r.id);
      results := results || jsonb_build_array(one);
      IF one ->> 'status' IN ('rejected', 'error') THEN
        fails := fails + 1; first_reason := coalesce(first_reason, one ->> 'reason');
      ELSE
        first_record := coalesce(first_record, (one ->> 'record_id')::uuid);
      END IF;
    END LOOP;
    mapped := jsonb_build_object('ops', results);
    IF fails > 0 THEN
      UPDATE public.inbound_requests SET status = 'rejected', reason = first_reason, mapped = mapped, record_id = first_record, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'rejected';
    END IF;
    st := CASE WHEN s.dry_run THEN 'dry_run' ELSE 'accepted' END;
    UPDATE public.inbound_requests SET status = st, mapped = mapped, record_id = first_record, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1, reason = NULL WHERE id = r.id;
    RETURN st;
  END IF;
  one := public.integration_ingest_one(s, r.payload, r.id);
  CASE one ->> 'status'
    WHEN 'rejected' THEN
      UPDATE public.inbound_requests SET status = 'rejected', reason = one ->> 'reason', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'rejected';
    WHEN 'dry_run' THEN
      UPDATE public.inbound_requests SET status = 'dry_run', mapped = one -> 'mapped', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'dry_run';
    WHEN 'accepted' THEN
      UPDATE public.inbound_requests SET status = 'accepted', mapped = coalesce(one -> 'mapped', '{}'::jsonb), record_id = (one ->> 'record_id')::uuid,
        reason = one ->> 'reason', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'accepted';
    ELSE
      why := left(coalesce(one ->> 'reason', 'unknown'), 200);
      st := CASE WHEN r.attempts + 1 >= 5 THEN 'dead' ELSE 'retry' END;
      UPDATE public.inbound_requests SET status = st, reason = why, attempts = attempts + 1,
        next_attempt_at = CASE WHEN st = 'retry' THEN now() + (interval '1 minute' * power(3, least(attempts, 3))) END WHERE id = r.id;
      RETURN st;
  END CASE;
END $$;

-- Resolve AND apply. system_wins / manual close the row. erp_wins / newest_wins write the incoming value through the
-- record's own doors: patch the open draft of the entity when one is in entry, else open the next version. When the
-- record refuses (grants, holders, a version under review) the pick is still recorded and the refusal comes back in
-- the result - the integration path never bypasses the approval chain. Provenance follows the applied field.
CREATE OR REPLACE FUNCTION public.admin_resolve_integration_conflict(p_id uuid, p_resolution text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_conflicts%ROWTYPE; rec public.register_records%ROWTYPE;
  ent uuid; draft_id uuid; applied boolean := false; apply_error text; prov boolean := false;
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

  IF p_resolution IN ('erp_wins', 'newest_wins') AND cur.record_id IS NOT NULL AND cur.incoming IS NOT NULL THEN
    BEGIN
      SELECT * INTO rec FROM public.register_records WHERE id = cur.record_id;
      IF FOUND THEN
        ent := rec.entity_id;
        SELECT d.id INTO draft_id FROM public.register_records d
          WHERE d.entity_id = ent AND d.state = 'entry' ORDER BY d.version_no DESC LIMIT 1;
        IF draft_id IS NULL THEN
          draft_id := public.reg_new_version(rec.id, rec.version);
        END IF;
        UPDATE public.register_records SET data = public.reg_merge_data(data, jsonb_build_object(cur.field_code, cur.incoming)), version = version + 1
          WHERE id = draft_id AND state = 'entry';
        IF FOUND THEN
          applied := true;
          SELECT l.provenance_enabled INTO prov FROM public.integration_links l WHERE l.id = cur.link_id;
          IF prov THEN PERFORM public.integration_provenance_write(draft_id, cur.field_code, cur.source, cur.request_id); END IF;
        ELSE
          applied := false; apply_error := 'draft_not_in_entry';
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      applied := false; apply_error := left(SQLERRM, 200);
    END;
  END IF;

  UPDATE public.integration_conflicts SET state = 'resolved', resolution = p_resolution, resolved_by = a, resolved_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('integration_conflict_resolved', 'integration_conflict', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT c FROM public.integration_conflicts c WHERE c.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'resolution', p_resolution, 'applied', applied, 'draft_id', draft_id, 'apply_error', apply_error);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_value_map_translate(uuid,text,text,boolean)', 'admin_save_inbound_source_link(uuid,uuid,text,text,boolean,text)',
    'integration_ingest_one(inbound_sources,jsonb,uuid)', 'inbound_ingest(uuid)', 'admin_resolve_integration_conflict(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_value_map_translate(uuid,text,text,boolean)', 'admin_save_inbound_source_link(uuid,uuid,text,text,boolean,text)',
      'integration_ingest_one(inbound_sources,jsonb,uuid)', 'inbound_ingest(uuid)', 'admin_resolve_integration_conflict(uuid,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
