-- 202701010900_core17_sql_contract_fixes (CORE-17): the live API/SQL
-- contract gate and plpgsql_check on the fresh database found real faults
-- behind the checker's false positives; this migration fixes the faults,
-- never the gate. (1) integration_links is a closed door table (RLS, no
-- policy) yet the ERP health job updated it directly as sham_app, so the
-- health snapshot silently updated 0 rows: a definer door now stores it,
-- gated on the signed integration_health job context (or a system admin).
-- (2) pmo_portfolio_members.board_seat was created lazily by a write door
-- via ALTER TABLE, so reads before the first save hit a missing column:
-- the column is created here and the board doors use it directly.
-- (3) Record variables reused across shapes / untyped record casts that
-- plpgsql_check rightly rejects are typed or scalarised, with identical
-- behaviour. (4) The _arc19_core originals of excel_retention_purge,
-- inbound_ingest and steering_notify are orphaned: CORE-12 inlined the
-- caller check into the wrappers, nothing calls the cores, and their
-- bodies are the broken pre-fix versions, so they are dropped.
-- Mirror: db/sql/202701010900_core17_sql_contract_fixes.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- (1) Health snapshot door for the closed integration_links table.
CREATE OR REPLACE FUNCTION public.integration_link_health_store(p_link uuid, p_health jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'integration_health'
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'integration_link_health_store: integration_health job or system admin required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_health IS NULL OR jsonb_typeof(p_health) <> 'object' THEN
    RAISE EXCEPTION 'integration_link_health_store: health snapshot must be an object'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.integration_links SET health = p_health, updated_at = now() WHERE id = p_link;
  RETURN FOUND;
END $$;
DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.integration_link_health_store(uuid, jsonb) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.integration_link_health_store(uuid, jsonb) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO sham_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.integration_link_health_store(uuid, jsonb) TO pmis_app';
  END IF;
END $$;

-- (2) board_seat is a real column, created once here.
ALTER TABLE public.pmo_portfolio_members ADD COLUMN IF NOT EXISTS board_seat text;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_board_save(p_portfolio_id uuid, p_user_id uuid, p_seat text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE existed boolean := false;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_seat NOT IN ('chair','member') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT EXISTS (SELECT 1 FROM public.pmo_portfolio_members WHERE portfolio_id=p_portfolio_id AND user_id=p_user_id AND level='executive') INTO existed;
  INSERT INTO public.pmo_portfolio_members(portfolio_id,user_id,level,board_seat,created_by)
  VALUES (p_portfolio_id,p_user_id,'executive',p_seat,public.app_actor())
  ON CONFLICT (portfolio_id,user_id) DO UPDATE SET level='executive', board_seat=EXCLUDED.board_seat;
  PERFORM public.log_audit_write('pmo_portfolio_board_save','pmo_portfolio_member',p_portfolio_id::text||':'||p_user_id::text,NULL,jsonb_build_object('seat',p_seat),btrim(p_reason));
  RETURN jsonb_build_object('portfolio_id',p_portfolio_id,'user_id',p_user_id,'seat',p_seat,'store','pmo_portfolio_members_3913','created',NOT existed);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_board_json(p_portfolio_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE members jsonb := '[]'::jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',user_id,'seat',coalesce(board_seat,'member'),'created_at',created_at) ORDER BY (board_seat='chair') DESC, created_at),'[]'::jsonb)
    INTO members
    FROM public.pmo_portfolio_members WHERE portfolio_id=p_portfolio_id AND level='executive';
  RETURN jsonb_build_object('portfolio_id',p_portfolio_id,'members',members,'store','pmo_portfolio_members_3913');
END $$;

-- (3) Typed/scalar variables, identical behaviour.
CREATE OR REPLACE FUNCTION public.construction_pack_scope_visible(p_contract_ref text, p_project_ref text, p_site_ref text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  regs int[] := public.wf_actor_regions('contract_lifecycle', 'view');
  anchored boolean := false;
  v_region_id integer; v_project_id uuid; v_site_id uuid; v_project_label text;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF p_site_ref IS NOT NULL AND btrim(p_site_ref) <> '' THEN
    SELECT s.region_id, s.project_id INTO v_region_id, v_project_id FROM public.sites s
     WHERE s.site_code = p_site_ref OR s.id::text = p_site_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    anchored := true;
    IF regs IS NOT NULL AND NOT (v_region_id = ANY (regs)) THEN RETURN false; END IF;
    IF NOT public.app_project_visible(v_project_id) THEN RETURN false; END IF;
  END IF;
  IF p_project_ref IS NOT NULL AND btrim(p_project_ref) <> '' THEN
    SELECT p.id, p.region_id INTO v_project_id, v_region_id FROM public.projects p
     WHERE p.code = p_project_ref OR p.id::text = p_project_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    anchored := true;
    IF regs IS NOT NULL AND v_region_id IS NOT NULL AND NOT (v_region_id = ANY (regs)) THEN RETURN false; END IF;
    IF NOT public.app_project_visible(v_project_id) THEN RETURN false; END IF;
  END IF;
  IF p_contract_ref IS NOT NULL AND btrim(p_contract_ref) <> '' THEN
    SELECT c.site_id, c.project_label INTO v_site_id, v_project_label FROM public.pmo_contracts c WHERE c.contract_ref = p_contract_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    IF v_site_id IS NOT NULL THEN
      anchored := true;
      SELECT s.region_id, s.project_id INTO v_region_id, v_project_id FROM public.sites s WHERE s.id = v_site_id;
      IF NOT FOUND THEN RETURN false; END IF;
      IF regs IS NOT NULL AND NOT (v_region_id = ANY (regs)) THEN RETURN false; END IF;
      IF NOT public.app_project_visible(v_project_id) THEN RETURN false; END IF;
    ELSIF v_project_label IS NOT NULL AND btrim(v_project_label) <> '' THEN
      SELECT p.id, p.region_id INTO v_project_id, v_region_id FROM public.projects p
       WHERE p.code = v_project_label OR p.id::text = v_project_label LIMIT 1;
      IF NOT FOUND THEN RETURN false; END IF;
      anchored := true;
      IF regs IS NOT NULL AND v_region_id IS NOT NULL AND NOT (v_region_id = ANY (regs)) THEN RETURN false; END IF;
      IF NOT public.app_project_visible(v_project_id) THEN RETURN false; END IF;
    END IF;
  END IF;
  RETURN anchored;
END $$;

CREATE OR REPLACE FUNCTION public.entity_ref(p_kind text, p_id uuid) RETURNS TABLE (kind text, id uuid, label text, state text, site_id uuid, region_id integer, href text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE k public.entity_kinds%ROWTYPE; sql text; v_label text; v_state text; v_site_id text; v_region_id integer; v_rows integer;
BEGIN
  SELECT * INTO k FROM public.entity_kinds e WHERE e.kind = p_kind AND e.is_active;
  IF NOT FOUND THEN RETURN; END IF;
  sql := format('SELECT (%s)::text AS label, (%s)::text AS state, (%s)::text AS site_id, (%s)::int AS region_id FROM public.%I t WHERE t.%I = $1%s LIMIT 1',
    k.label_expr, coalesce(k.state_expr, 'NULL::text'), coalesce(k.site_expr, 'NULL::text'), coalesce(k.region_expr, 'NULL::int'),
    k.source_table, k.id_column, coalesce(' AND ' || k.where_extra, ''));
  EXECUTE sql INTO v_label, v_state, v_site_id, v_region_id USING p_id;
  -- EXECUTE does not set FOUND: test the row count it leaves behind.
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RETURN; END IF;
  kind := k.kind; id := p_id; label := v_label; state := v_state; site_id := v_site_id::uuid; region_id := v_region_id;
  href := CASE WHEN k.href_template IS NULL THEN NULL ELSE replace(replace(k.href_template, '{id}', p_id::text), '{site_id}', coalesce(v_site_id, '')) END;
  RETURN NEXT;
END $$;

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

CREATE OR REPLACE FUNCTION public.pmo_change_steering_decision_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ch uuid; pf uuid; ch_code text;
BEGIN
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
     RETURNING portfolio_id, code INTO pf, ch_code;
    IF pf IS NOT NULL THEN
      INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason)
      VALUES (ch, 'approve', NEW.signed_by, 'Steering committee decision ' || NEW.id::text);
      INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
      VALUES (pf, ch, 'decided', NEW.signed_by,
        jsonb_build_object('decision', 'approve', 'code', ch_code, 'steering_decision_id', NEW.id));
    END IF;
  ELSIF NEW.outcome = 'rejected' THEN
    UPDATE public.pmo_change_requests SET status = 'rejected',
      decided_by = coalesce(NEW.signed_by, decided_by), decided_at = now(),
      updated_at = now(), row_version = row_version + 1
     WHERE id = ch AND status IN ('submitted', 'under_review');
  END IF;
  RETURN NEW;
END $$;

-- The plc22 steering-decide core still declares its gate row as an untyped
-- record (the table sorted after its carrier); type it in place from the
-- live definition so every other line stays byte-identical.
DO $$
DECLARE def text; nd text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'plc22_initiation_steering_decide_arc19_core';
  IF def IS NULL THEN RAISE EXCEPTION 'plc22 core not found'; END IF;
  nd := replace(def, 'gate record;', 'gate public.pmo_stage_gate_decisions%ROWTYPE;');
  IF nd = def THEN RAISE EXCEPTION 'plc22 core gate declaration anchor not found'; END IF;
  EXECUTE nd;
END $$;

-- (4) Orphaned pre-fix cores; the wrappers carry the caller check inline
-- since CORE-12 and nothing calls these.
DROP FUNCTION IF EXISTS public.excel_retention_purge_arc19_core();
DROP FUNCTION IF EXISTS public.inbound_ingest_arc19_core(uuid);
DROP FUNCTION IF EXISTS public.steering_notify_arc19_core(uuid[], text, text, text);
