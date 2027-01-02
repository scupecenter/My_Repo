-- CORE-17 plpgsql_check fixes: genuine static defects the checker found.
-- Mirror: db/sql/202612312102_core17_plpgsql_fixes.sql (kept identical).
-- 1. pmo_portfolio_members.board_seat was added only dynamically by one
--    door; pmo_portfolio_board_json reads it unconditionally.
ALTER TABLE public.pmo_portfolio_members ADD COLUMN IF NOT EXISTS board_seat text;

-- 2. construction_pack_scope_visible reused one record variable with three
--    different row shapes; use scalars so each shape is exact.
CREATE OR REPLACE FUNCTION public.construction_pack_scope_visible(p_contract_ref text, p_project_ref text, p_site_ref text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  regs int[] := public.wf_actor_regions('contract_lifecycle', 'view');
  anchored boolean := false;
  v_region int; v_project uuid; v_site uuid; v_label text;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF p_site_ref IS NOT NULL AND btrim(p_site_ref) <> '' THEN
    SELECT s.region_id, s.project_id INTO v_region, v_project FROM public.sites s
     WHERE s.site_code = p_site_ref OR s.id::text = p_site_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    anchored := true;
    IF regs IS NOT NULL AND NOT (v_region = ANY (regs)) THEN RETURN false; END IF;
    IF NOT public.app_project_visible(v_project) THEN RETURN false; END IF;
  END IF;
  IF p_project_ref IS NOT NULL AND btrim(p_project_ref) <> '' THEN
    SELECT p.id, p.region_id INTO v_project, v_region FROM public.projects p
     WHERE p.code = p_project_ref OR p.id::text = p_project_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    anchored := true;
    IF regs IS NOT NULL AND v_region IS NOT NULL AND NOT (v_region = ANY (regs)) THEN RETURN false; END IF;
    IF NOT public.app_project_visible(v_project) THEN RETURN false; END IF;
  END IF;
  IF p_contract_ref IS NOT NULL AND btrim(p_contract_ref) <> '' THEN
    SELECT c.site_id, c.project_label INTO v_site, v_label FROM public.pmo_contracts c WHERE c.contract_ref = p_contract_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    IF v_site IS NOT NULL THEN
      anchored := true;
      SELECT s.region_id, s.project_id INTO v_region, v_project FROM public.sites s WHERE s.id = v_site;
      IF NOT FOUND THEN RETURN false; END IF;
      IF regs IS NOT NULL AND NOT (v_region = ANY (regs)) THEN RETURN false; END IF;
      IF NOT public.app_project_visible(v_project) THEN RETURN false; END IF;
    ELSIF v_label IS NOT NULL AND btrim(v_label) <> '' THEN
      SELECT p.id, p.region_id INTO v_project, v_region FROM public.projects p
       WHERE p.code = v_label OR p.id::text = v_label LIMIT 1;
      IF NOT FOUND THEN RETURN false; END IF;
      anchored := true;
      IF regs IS NOT NULL AND v_region IS NOT NULL AND NOT (v_region = ANY (regs)) THEN RETURN false; END IF;
      IF NOT public.app_project_visible(v_project) THEN RETURN false; END IF;
    END IF;
  END IF;
  RETURN anchored;
END $$;

-- 3. excel retention purge read system_log.created_at; the column is `at`.
CREATE OR REPLACE FUNCTION public.excel_retention_purge_arc19_core() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer; n integer;
BEGIN
  PERFORM public.arc19_caller_check('excel_retention_purge');
  days := greatest(1, coalesce((public.excel_security_cfg() ->> 'retention_days')::integer, 30));
  DELETE FROM public.system_log
   WHERE context ->> 'excel_artefact' = 'true'
     AND at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- 4. perf57 tick passed a bare record to perf57_record_json(perf57_records).
CREATE OR REPLACE FUNCTION public.perf57_trigger_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.perf57_records%ROWTYPE; escalated int := 0; dispatched jsonb;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'perf57: actor or signed job required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('sham.perf57_triggers')) THEN
    RETURN jsonb_build_object('escalated', 0, 'locked', true); END IF;
  FOR r IN SELECT * FROM public.perf57_records
           WHERE deleted_at IS NULL AND due_at IS NOT NULL AND due_at < now()
             AND status IN ('open','pending','quarantined','active','awaiting-approval')
             AND NOT EXISTS (SELECT 1 FROM public.perf57_events e WHERE e.record_id = perf57_records.id
                             AND e.event = 'escalated' AND e.created_at > now() - interval '12 hours')
           ORDER BY due_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    INSERT INTO public.perf57_events (record_id, item_code, event, payload)
    VALUES (r.id, r.item_code, 'escalated', jsonb_build_object('due_at', r.due_at, 'status', r.status));
    INSERT INTO public.perf57_outbox (record_id, item_code, recipient_id, title, body, link)
    VALUES (r.id, r.item_code, r.owner_id, 'Overdue PLC item ' || r.item_code, r.title, '/pmo/settings/perf57');
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, module_key, via, job_name)
    VALUES ('perf57_escalated', 'perf57_record', r.id::text, public.perf57_record_json(r), 'due date passed', 'deliverables', 'job', 'perf57_triggers');
    escalated := escalated + 1;
  END LOOP;
  dispatched := public.perf57_outbox_dispatch(100);
  RETURN jsonb_build_object('escalated', escalated, 'outbox', dispatched);
END $$;

-- 5. pmo change steering trigger: variable `code` collided with the column.
CREATE OR REPLACE FUNCTION public.pmo_change_steering_decision_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ch uuid; pf uuid; chg_code text;
BEGIN
  -- grant-gate: trigger-internal, fired only by a steering_decisions insert
  SELECT coalesce(s.change_id,
           (SELECT p.id FROM public.pmo_change_requests p
             WHERE p.register_record_id = s.register_record_id LIMIT 1))
    INTO ch FROM public.steering_submissions s WHERE id = NEW.submission_id;
  IF ch IS NULL THEN RETURN NEW; END IF;
  IF NEW.outcome IN ('approved', 'approved_with_conditions') THEN
    UPDATE public.pmo_change_requests SET status = 'approved',
      decided_by = coalesce(NEW.signed_by, decided_by), decided_at = now(),
      updated_at = now(), row_version = row_version + 1
     WHERE id = ch AND status IN ('submitted', 'under_review')
     RETURNING portfolio_id, code INTO pf, chg_code;
    IF pf IS NOT NULL THEN
      INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason)
      VALUES (ch, 'approve', NEW.signed_by, 'Steering committee decision ' || NEW.id::text);
      INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
      VALUES (pf, ch, 'decided', NEW.signed_by,
        jsonb_build_object('decision', 'approve', 'code', chg_code, 'steering_decision_id', NEW.id));
    END IF;
  ELSIF NEW.outcome = 'rejected' THEN
    UPDATE public.pmo_change_requests SET status = 'rejected',
      decided_by = coalesce(NEW.signed_by, decided_by), decided_at = now(),
      updated_at = now(), row_version = row_version + 1
     WHERE id = ch AND status IN ('submitted', 'under_review');
  END IF;
  RETURN NEW;
END $$;

-- 6. inbound ingest: variable `mapped` collided with inbound_requests.mapped.
CREATE OR REPLACE FUNCTION public.inbound_ingest_arc19_core(p_request uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.inbound_requests%ROWTYPE; s public.inbound_sources%ROWTYPE; one jsonb; op jsonb;
  results jsonb := '[]'::jsonb; fails int := 0; first_reason text; first_record uuid; st text; why text; v_mapped jsonb;
BEGIN
  PERFORM public.arc19_caller_check('inbound_ingest');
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
    v_mapped := jsonb_build_object('ops', results);
    IF fails > 0 THEN
      UPDATE public.inbound_requests SET status = 'rejected', reason = first_reason, mapped = v_mapped, record_id = first_record, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
      RETURN 'rejected';
    END IF;
    st := CASE WHEN s.dry_run THEN 'dry_run' ELSE 'accepted' END;
    UPDATE public.inbound_requests SET status = st, mapped = v_mapped, record_id = first_record, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1, reason = NULL WHERE id = r.id;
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

-- 7. steering notify: notifications.channel is the NotifyChannel enum.
CREATE OR REPLACE FUNCTION public.steering_notify_arc19_core(p_users uuid[], p_title text, p_body text, p_link text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.arc19_caller_check('steering_notify');
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT DISTINCT x.id, 'in_app'::public."NotifyChannel", 'system', left(p_title, 200), left(p_body, 2000), p_link
  FROM public.users x WHERE x.id = ANY (p_users) AND x.status = 'active' AND x.deleted_at IS NULL;
END $$;
