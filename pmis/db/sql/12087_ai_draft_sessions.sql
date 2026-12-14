-- 12087_ai_draft_sessions: persisted multi-step AI draft sessions on
-- carrier #3873 (PLC-031). No new table and no parallel engine: a
-- session is one ai48_records row (kind ai-creation-draft-session)
-- whose payload carries the draft, its diff inputs, the named
-- reviewer/approver participants and the step log. This migration
-- only widens the existing ai48 doors so a named participant (never
-- a body-supplied scope) can open and advance a session they were
-- named on at proposal time, and aligns ai48_item_module with the
-- TypeScript permission mapping for the wbs21 items. Participants
-- can never be widened by a non-owner: a save by a participant must
-- keep the stored participant list unchanged. Every door still
-- checks app_has_permission / app_actor_is_admin against the real
-- permission grid, writes ai48_events + audit_log, and scope stays
-- server-derived (app_actor(), wf_actor_regions).
-- Mirror: db/sql/12087_ai_draft_sessions.sql (kept byte-identical to
-- prisma/migrations/12087_ai_draft_sessions/migration.sql).

CREATE OR REPLACE FUNCTION public.ai48_item_module(p_item text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE
  WHEN p_item IN ('AI-04.04','AI-08.02','MOB-04','MOB-18') THEN 'quality'
  WHEN p_item IN ('AI-06.02','AI-06.03','AI-06.06','QAL-28') THEN 'library'
  WHEN p_item IN ('AI-08.03','AI-08.04') THEN 'rf_design'
  WHEN p_item = 'AI-08.05' THEN 'sites'
  WHEN p_item IN ('AI-09.03','AI-09.05') THEN 'risks'
  WHEN p_item = 'AI-10.02' THEN 'procurement'
  WHEN p_item IN ('AI-03.17','QAL-08') THEN 'reports'
  WHEN p_item = 'QAL-25' THEN 'audit'
  WHEN p_item = 'AI-07.01' THEN 'meetings'
  WHEN p_item IN ('AI-07.04','AI-07.05') THEN 'mail.self'
  WHEN p_item IN ('MOB-13','MOB-11') THEN 'messages'
  WHEN p_item IN ('SEC-06','MOB-16','SURF-09') THEN 'admin.settings'
  WHEN p_item IN ('PLC-029','PLC-030') THEN 'deliverables'
  WHEN p_item IN ('PLC-031','PLC-032','PLC-033') THEN 'task_definitions'
  WHEN p_item IN ('PLC-034','PLC-035','PLC-036') THEN 'baseline'
  WHEN p_item = 'PLC-037' THEN 'change_control'
  WHEN p_item IN ('PLC-038','PLC-039','PLC-040') THEN 'workflow_versions'
  WHEN p_item = 'APPROVED38-26' THEN 'readiness'
  WHEN p_item = 'APPROVED38-27' THEN 'warehouse'
  WHEN p_item = 'APPROVED38-28' THEN 'change_control'
  WHEN p_item = 'APPROVED38-29' THEN 'meetings'
  WHEN p_item IN ('APPROVED38-30','APPROVED38-31') THEN 'reports'
  WHEN p_item = 'APPROVED38-32' THEN 'contractors'
  WHEN p_item IN ('AI-09.02','AI-09.04') THEN 'risks'
  ELSE 'ai' END $$;

-- True when the actor is a named participant of a draft session
-- record (payload.session.participants, fixed at proposal time).
CREATE OR REPLACE FUNCTION public.ai48_session_participant(p_payload jsonb, p_actor uuid) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_actor IS NOT NULL AND coalesce(
    (p_payload -> 'session' -> 'participants') @> to_jsonb(p_actor::text), false)
$$;

CREATE OR REPLACE FUNCTION public.ai48_record_save(p_item text, p_kind text, p_id uuid, p_title text,
  p_payload jsonb, p_links jsonb, p_project text, p_region int, p_status text, p_idem text, p_due timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid; r public.ai48_records; regions int[];
BEGIN
  actor := public.ai48_require(p_item, 'edit');
  IF p_links IS NOT NULL AND jsonb_typeof(p_links) <> 'array' THEN RAISE EXCEPTION 'ai48: links must be an array' USING ERRCODE = 'raise_exception'; END IF;
  regions := public.wf_actor_regions(public.ai48_item_module(p_item), 'edit'::"PermissionAction");
  IF p_region IS NOT NULL AND regions IS NOT NULL AND NOT (p_region = ANY (regions)) THEN
    RAISE EXCEPTION 'ai48: region outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ai48_records (item_code, kind, owner_id, project_code, region_id, status, title, payload, links, idempotency_key, due_at)
    VALUES (p_item, p_kind, actor, nullif(btrim(coalesce(p_project,'')),''), p_region,
            coalesce(nullif(p_status,''),'open'), coalesce(p_title,''), coalesce(p_payload,'{}'::jsonb),
            coalesce(p_links,'[]'::jsonb), nullif(p_idem,''), p_due)
    ON CONFLICT (owner_id, item_code, kind, idempotency_key) WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL
    DO UPDATE SET updated_at = public.ai48_records.updated_at
    RETURNING * INTO r;
  ELSE
    SELECT * INTO r FROM public.ai48_records WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
    IF r IS NULL THEN RAISE EXCEPTION 'ai48: record not found' USING ERRCODE = 'raise_exception'; END IF;
    IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
       AND NOT public.ai48_session_participant(r.payload, actor) THEN
      RAISE EXCEPTION 'ai48: only the owner, a named session participant or an admin may change this record' USING ERRCODE = 'insufficient_privilege'; END IF;
    -- A participant advances the session; they never widen who may
    -- open it. Only the owner or an admin changes participants.
    IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
       AND coalesce(p_payload -> 'session' -> 'participants', '[]'::jsonb)
           IS DISTINCT FROM coalesce(r.payload -> 'session' -> 'participants', '[]'::jsonb) THEN
      RAISE EXCEPTION 'ai48: session participants are fixed by the owner' USING ERRCODE = 'insufficient_privilege'; END IF;
    UPDATE public.ai48_records SET title = coalesce(p_title, title), payload = coalesce(p_payload, payload),
      links = coalesce(p_links, links), project_code = coalesce(nullif(btrim(coalesce(p_project,'')),''), project_code),
      region_id = coalesce(p_region, region_id), status = coalesce(nullif(p_status,''), status),
      due_at = coalesce(p_due, due_at), version = version + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO r;
  END IF;
  INSERT INTO public.ai48_events (record_id, item_code, event, actor_id, payload)
  VALUES (r.id, r.item_code, CASE WHEN p_id IS NULL THEN 'created' ELSE 'updated' END, actor,
          jsonb_build_object('kind', r.kind, 'status', r.status, 'version', r.version));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('ai48_record_save', 'ai48_record', r.id::text, actor, public.ai48_record_json(r), 'ai', 'api');
  RETURN public.ai48_record_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_record_list(p_item text, p_kind text, p_status text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid; regions int[]; see_all boolean;
BEGIN
  actor := public.ai48_require(p_item, 'view');
  regions := public.wf_actor_regions(public.ai48_item_module(p_item), 'view'::"PermissionAction");
  see_all := public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
             OR public.app_has_permission(actor, 'ai', 'view_audit'::"PermissionAction");
  RETURN coalesce((SELECT jsonb_agg(public.ai48_record_json(x) ORDER BY x.updated_at DESC) FROM (
    SELECT * FROM public.ai48_records r WHERE r.deleted_at IS NULL AND r.item_code = p_item
      AND (p_kind IS NULL OR r.kind = p_kind) AND (p_status IS NULL OR r.status = p_status)
      AND (see_all OR r.owner_id = actor OR public.ai48_session_participant(r.payload, actor))
      AND (regions IS NULL OR r.region_id IS NULL OR r.region_id = ANY (regions))
    ORDER BY r.updated_at DESC LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_record_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.ai48_records; actor uuid; regions int[];
BEGIN
  SELECT * INTO r FROM public.ai48_records WHERE id = p_id AND deleted_at IS NULL;
  IF r IS NULL THEN RAISE EXCEPTION 'ai48: record not found' USING ERRCODE = 'raise_exception'; END IF;
  actor := public.ai48_require(r.item_code, 'view');
  regions := public.wf_actor_regions(public.ai48_item_module(r.item_code), 'view'::"PermissionAction");
  IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
     AND NOT public.app_has_permission(actor, 'ai', 'view_audit'::"PermissionAction")
     AND NOT public.ai48_session_participant(r.payload, actor) THEN
    RAISE EXCEPTION 'ai48: not your record' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF regions IS NOT NULL AND r.region_id IS NOT NULL AND NOT (r.region_id = ANY (regions)) THEN
    RAISE EXCEPTION 'ai48: region outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.ai48_record_json(r);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.ai48_item_module(text)',
    'public.ai48_session_participant(jsonb,uuid)',
    'public.ai48_record_save(text,text,uuid,text,jsonb,jsonb,text,integer,text,text,timestamptz)',
    'public.ai48_record_list(text,text,text,integer)',
    'public.ai48_record_get(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
