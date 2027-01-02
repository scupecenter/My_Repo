-- 202701021343_om_rel_tail: REL-04/06/10/11/12/13 tail closure on carrier #4463.
-- Byte order runs 12890 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/202701021343_om_rel_tail.sql (byte-identical).
DO $t12890$ BEGIN
  IF to_regclass('public.om_tickets') IS NULL OR to_regclass('public.om_ptw_loto') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $t12890body$
SELECT set_config('app.region_ids', '*', true);

-- REL-04 break-glass maker-checker (second approver, distinct person).
CREATE OR REPLACE FUNCTION public.om_ptw_transition(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.om_ptw_loto%ROWTYPE;
  cfg jsonb := public.om_permits_settings('om.ptw_loto');
  act text := p ->> 'action';
  actor uuid := public.app_actor();
  ttl int := greatest(coalesce((cfg ->> 'ttl_hours')::int, 12), 1);
  subj jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'PTW requires a signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'PTW/LOTO is switched off (om.ptw_loto)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF act = 'request' THEN
    PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
    IF coalesce((p ->> 'requires_loto')::boolean, false)
       AND coalesce((cfg ->> 'loto_high_energy_only')::boolean, true)
       AND coalesce(nullif(p ->> 'energy_level', ''), 'high') <> 'high' THEN
      RAISE EXCEPTION 'LOTO is configured for high-energy work only (om.ptw_loto)'
        USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.om_ptw_loto
      (region_id, work_order_record_id, site_id, asset_id, permit_record_id,
       requires_loto, ttl_expires_at, status, lock_owner_id, requested_by, energy_level)
    VALUES ((p ->> 'region_id')::int, nullif(p ->> 'work_order_record_id', '')::uuid,
      (p ->> 'site_id')::uuid, nullif(p ->> 'asset_id', '')::uuid,
      nullif(p ->> 'permit_record_id', '')::uuid,
      coalesce((p ->> 'requires_loto')::boolean, false),
      coalesce(nullif(p ->> 'ttl_expires_at', '')::timestamptz,
               now() + make_interval(hours => ttl)),
      'requested',
      CASE WHEN coalesce((p ->> 'requires_loto')::boolean, false)
           THEN coalesce(nullif(p ->> 'lock_owner_id', '')::uuid, actor) END,
      actor, nullif(p ->> 'energy_level', ''))
    RETURNING * INTO r;
  ELSE
    SELECT * INTO r FROM public.om_ptw_loto
     WHERE id = (p ->> 'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PTW not found' USING ERRCODE = 'no_data_found';
    END IF;
    PERFORM public.om_ops_guard(r.region_id, 'edit', true);
    IF act = 'approve' THEN
      IF r.status <> 'requested' THEN
        RAISE EXCEPTION 'PTW approve needs a requested permit' USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      IF r.requested_by IS NOT NULL AND actor = r.requested_by THEN
        RAISE EXCEPTION 'PTW approver must differ from requester (maker-checker)'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF NOT public.app_has_permission(actor, 'corrective_work_orders', 'approve'::"PermissionAction") THEN
        RAISE EXCEPTION 'PTW approve needs the corrective_work_orders approve grant'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      UPDATE public.om_ptw_loto SET status = 'approved', approved_by = actor,
        approved_at = now(),
        ttl_expires_at = coalesce(ttl_expires_at, now() + make_interval(hours => ttl))
       WHERE id = r.id RETURNING * INTO r;
    ELSIF act = 'start' THEN
      IF r.status <> 'approved' THEN
        RAISE EXCEPTION 'PTW start needs an approved permit' USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      IF r.ttl_expires_at IS NULL OR r.ttl_expires_at < now() THEN
        RAISE EXCEPTION 'PTW expired: cannot start work' USING ERRCODE = 'restrict_violation';
      END IF;
      UPDATE public.om_ptw_loto SET status = 'in_progress',
        started_by = actor, started_at = now()
       WHERE id = r.id RETURNING * INTO r;
    ELSIF act = 'release_lock' THEN
      IF NOT r.requires_loto OR r.lock_owner_id IS NULL THEN
        RAISE EXCEPTION 'PTW has no LOTO lock to release' USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      IF actor <> r.lock_owner_id THEN
        RAISE EXCEPTION 'Only the lock owner releases the lock; use break_glass otherwise'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      UPDATE public.om_ptw_loto SET lock_released_by = actor, lock_released_at = now()
       WHERE id = r.id RETURNING * INTO r;
    ELSIF act = 'break_glass' THEN
      IF char_length(btrim(coalesce(p ->> 'break_glass_reason', ''))) < 10 THEN
        RAISE EXCEPTION 'Break-glass needs a documented reason (10+ chars)'
          USING ERRCODE = 'check_violation';
      END IF;
      -- REL-04: the second approver is a different person from the
      -- releaser, the lock owner and the requester, holding the approve
      -- grant; the releaser can never approve their own break-glass
      -- (the guard trigger enforces the same separation on any write).
      IF coalesce((cfg ->> 'break_glass_maker_checker')::boolean, true)
         AND (nullif(p ->> 'break_glass_approved_by', '') IS NULL
              OR (p ->> 'break_glass_approved_by')::uuid IN (actor, r.lock_owner_id, r.requested_by)
              OR NOT public.app_has_permission((p ->> 'break_glass_approved_by')::uuid,
                   'corrective_work_orders', 'approve'::"PermissionAction")) THEN
        RAISE EXCEPTION 'Break-glass needs a second approver (break_glass_approved_by) distinct from releaser, lock owner and requester, with the approve grant'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      UPDATE public.om_ptw_loto SET lock_released_by = actor, lock_released_at = now(),
        break_glass_reason = btrim(p ->> 'break_glass_reason'),
        break_glass_approved_by = nullif(p ->> 'break_glass_approved_by', '')::uuid
       WHERE id = r.id RETURNING * INTO r;
    ELSIF act = 'close' THEN
      IF r.status NOT IN ('approved', 'in_progress') THEN
        RAISE EXCEPTION 'PTW close needs an approved or in-progress permit'
          USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      IF r.requires_loto AND r.lock_released_by IS NULL THEN
        RAISE EXCEPTION 'LOTO lock not released: cannot close' USING ERRCODE = 'restrict_violation';
      END IF;
      UPDATE public.om_ptw_loto SET status = 'closed'
       WHERE id = r.id RETURNING * INTO r;
    ELSE
      RAISE EXCEPTION 'PTW unknown action %', act USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  subj := jsonb_build_object('ptw_id', r.id, 'site_id', r.site_id, 'status', r.status,
    'region_id', r.region_id, 'work_order_record_id', r.work_order_record_id,
    'occurrence_key', 'om-ptw:' || r.id || ':' || r.status || ':' || act, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-ptw:' || r.id || ':' || r.status || ':' || act, 'om_ptw', 'ptw_' || r.status, subj,
          public.automation_event_subject_key(subj, 'om-ptw:' || r.id || ':' || r.status || ':' || act))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

-- REL-04 activation gate: safety-checked work cannot start while PTW is
-- switched off or without an approved, unexpired permit linked to the
-- work order. Fail-closed on every write path, not only the transition
-- door; activating om.ptw_loto in Settings is the way through.
CREATE OR REPLACE FUNCTION public.om_ptw_activation_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'in_progress'
     AND (OLD.status IS DISTINCT FROM 'in_progress'
          OR OLD.assignee_user_id IS DISTINCT FROM NEW.assignee_user_id)
     AND cardinality(coalesce(NEW.safety_checks, '{}')) > 0
     AND to_regclass('public.om_ptw_loto') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.om_ptw_loto w
                      WHERE w.work_order_record_id = NEW.work_order_record_id
                        AND w.status IN ('approved', 'in_progress')
                        AND w.ttl_expires_at IS NOT NULL AND w.ttl_expires_at > now()) THEN
    RAISE EXCEPTION 'om operations: safety-checked work needs an approved, unexpired PTW linked to the work order; activate om.ptw_loto in Settings > O&M and approve a permit first'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_ptw_activation_guard'
                  AND tgrelid = 'public.om_tickets'::regclass) THEN
    CREATE TRIGGER om_ptw_activation_guard
      BEFORE UPDATE OF status, assignee_user_id ON public.om_tickets
      FOR EACH ROW EXECUTE FUNCTION public.om_ptw_activation_guard();
  END IF;
END $$;

-- REL-04/06: PTW expiry is an emitted event (ptw_expired), swept daily.
CREATE OR REPLACE FUNCTION public.om_ptw_expiry_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0; subj jsonb;
BEGIN
  PERFORM public.arc19_caller_check('om_ptw_expiry_sweep');
  IF coalesce((public.om_permits_settings('om.ptw_loto') ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('expired', 0, 'skipped', 'ptw_off', 'can_execute', false);
  END IF;
  FOR r IN UPDATE public.om_ptw_loto
              SET status = 'expired', updated_at = now()
            WHERE status IN ('requested', 'approved', 'in_progress')
              AND ttl_expires_at IS NOT NULL AND ttl_expires_at < now()
            RETURNING * LOOP
    n := n + 1;
    subj := jsonb_build_object('ptw_id', r.id, 'site_id', r.site_id,
      'region_id', r.region_id, 'work_order_record_id', r.work_order_record_id,
      'occurrence_key', 'om-ptw:' || r.id || ':expired', 'can_execute', false);
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('om-ptw:' || r.id || ':expired', 'om_ptw', 'ptw_expired', subj,
            public.automation_event_subject_key(subj, 'om-ptw:' || r.id || ':expired'))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END LOOP;
  RETURN jsonb_build_object('expired', n, 'can_execute', false);
END $$;

-- Daily permits tick: lease alerts and PTW expiry gate independently,
-- so switching one off never silences the other.
CREATE OR REPLACE FUNCTION public.om_permits_daily_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE leases jsonb; ptw jsonb;
BEGIN
  IF coalesce((public.om_permits_settings('om.leases_permits') ->> 'enabled')::boolean, false) THEN
    leases := public.om_permits_expiry_sweep();
  ELSE
    leases := jsonb_build_object('alerts_considered', 0, 'expired', 0, 'skipped', 'permits_off');
  END IF;
  ptw := public.om_ptw_expiry_sweep();
  RETURN jsonb_build_object('leases', leases, 'ptw', ptw, 'can_execute', false);
END $$;

-- REL-06 critical-alarm event + starter rule retargeted to it.
CREATE OR REPLACE FUNCTION public.om_oss_alarm_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_oss_settings();
  r public.om_noc_events%ROWTYPE;
  v_dedupe text;
  v_mapped boolean;
  v_site uuid;
  v_asset uuid;
  v_policy text := coalesce(nullif(p ->> 'conflict_policy', ''), 'source_wins');
  subj jsonb;
  occ text;
  auto_ticket jsonb;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE
     AND NOT EXISTS (SELECT 1 FROM public.settings
                      WHERE key IN ('om.snmp_syslog', 'om.kafka_mqtt_bridge')
                        AND coalesce((value ->> 'enabled')::boolean, false)) THEN
    RAISE EXCEPTION 'connector ingestion is switched off (om.oss_ingestion / om.snmp_syslog / om.kafka_mqtt_bridge)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  v_dedupe := coalesce(nullif(p ->> 'dedupe_key', ''),
    'oss:' || coalesce(p ->> 'source_system', 'oss') || ':' ||
    coalesce(p ->> 'site_id', p ->> 'site_code', 'unmapped') || ':' ||
    coalesce(p ->> 'alarm_code', 'alarm'));
  v_site := nullif(p ->> 'site_id', '')::uuid;
  IF v_site IS NULL AND nullif(btrim(p ->> 'site_code'), '') IS NOT NULL
     AND to_regclass('public.sites') IS NOT NULL THEN
    SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END INTO v_site
      FROM public.sites WHERE site_code = btrim(p ->> 'site_code');
  END IF;
  v_asset := nullif(p ->> 'asset_id', '')::uuid;
  IF v_asset IS NULL AND nullif(btrim(p ->> 'asset_ref'), '') IS NOT NULL
     AND to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    EXECUTE 'SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END
               FROM public.asset_lifecycle
              WHERE asset_ref = $1 OR code = $1'
      INTO v_asset USING btrim(p ->> 'asset_ref');
  END IF;
  v_mapped := v_site IS NOT NULL OR v_asset IS NOT NULL;
  SELECT * INTO r FROM public.om_noc_events
   WHERE source_ref = p ->> 'source_ref'
      OR (dedupe_key = v_dedupe AND restored_at IS NULL)
   ORDER BY (source_ref = p ->> 'source_ref') DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    IF v_policy = 'reject'
       AND (r.severity IS DISTINCT FROM coalesce(nullif(p ->> 'severity', ''), r.severity)
            OR (v_asset IS NOT NULL AND r.asset_id IS NOT NULL AND r.asset_id <> v_asset)
            OR (v_site IS NOT NULL AND r.site_id IS NOT NULL AND r.site_id <> v_site)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'mapping_conflict',
        'id', r.id, 'conflict_policy', v_policy, 'can_execute', false);
    END IF;
    UPDATE public.om_noc_events SET
      occurrence_count = occurrence_count + CASE
        WHEN (p ->> 'started_at')::timestamptz > coalesce(last_seen_at, started_at) THEN 1 ELSE 0 END,
      last_seen_at = GREATEST(coalesce(last_seen_at, started_at), (p ->> 'started_at')::timestamptz),
      severity = CASE WHEN v_policy = 'local_wins' THEN severity
                      ELSE coalesce(nullif(p ->> 'severity', ''), severity) END,
      site_id = coalesce(site_id, v_site),
      asset_id = coalesce(asset_id, v_asset),
      custom = CASE WHEN v_policy = 'local_wins'
                      THEN coalesce(p -> 'custom', '{}'::jsonb) || custom
                      ELSE custom || coalesce(p -> 'custom', '{}'::jsonb) END,
      mapping_state = CASE WHEN coalesce(site_id, v_site) IS NOT NULL
                             OR coalesce(asset_id, v_asset) IS NOT NULL
                           THEN 'mapped' ELSE mapping_state END,
      restored_at = CASE
        WHEN nullif(p ->> 'restored_at', '') IS NOT NULL THEN (p ->> 'restored_at')::timestamptz
        WHEN r.restored_at IS NOT NULL AND (p ->> 'started_at')::timestamptz > r.restored_at THEN NULL
        ELSE restored_at END,
      started_at = CASE
        WHEN r.restored_at IS NOT NULL AND nullif(p ->> 'restored_at', '') IS NULL
             AND (p ->> 'started_at')::timestamptz > r.restored_at
        THEN (p ->> 'started_at')::timestamptz ELSE started_at END,
      updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
  ELSE
    BEGIN
      INSERT INTO public.om_noc_events
        (source_ref, region_id, project_id, site_id, site_code, severity, alarm_code,
         planned, started_at, restored_at, asset_id, serial_id, source_system,
         dedupe_key, occurrence_count, last_seen_at, mapping_state, custom)
      VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
              nullif(p ->> 'project_id', '')::uuid, v_site,
              nullif(p ->> 'site_code', ''), coalesce(nullif(p ->> 'severity', ''), 'medium'),
              nullif(p ->> 'alarm_code', ''), coalesce((p ->> 'planned')::boolean, false),
              (p ->> 'started_at')::timestamptz, nullif(p ->> 'restored_at', '')::timestamptz,
              v_asset, nullif(p ->> 'serial_id', '')::uuid,
              coalesce(nullif(p ->> 'source_system', ''), 'oss'), v_dedupe, 1,
              (p ->> 'started_at')::timestamptz,
              CASE WHEN v_mapped THEN 'mapped' ELSE 'unmapped' END,
              coalesce(p -> 'custom', '{}'::jsonb))
      ON CONFLICT (source_ref) DO UPDATE SET updated_at = now()
      RETURNING * INTO r;
    EXCEPTION WHEN unique_violation THEN
      UPDATE public.om_noc_events
         SET occurrence_count = occurrence_count + 1, updated_at = now()
       WHERE dedupe_key = v_dedupe AND restored_at IS NULL
      RETURNING * INTO r;
      IF r.id IS NULL THEN RAISE; END IF;
    END;
  END IF;
  occ := r.id::text || ':' || to_char(r.started_at, 'YYYYMMDDHH24MISS');
  subj := jsonb_build_object('noc_event_id', r.id, 'dedupe_key', v_dedupe,
    'severity', r.severity, 'mapping_state', r.mapping_state,
    'occurrence_count', r.occurrence_count, 'region_id', r.region_id,
    'project_id', r.project_id, 'site_id', r.site_id, 'asset_id', r.asset_id,
    'started_at', r.started_at, 'restored_at', r.restored_at,
    'occurrence_key', 'om-oss:alarm:' || occ, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-oss:alarm:' || occ, 'om_oss', 'alarm_ingested', subj,
          public.automation_event_subject_key(subj, 'om-oss:alarm:' || occ))
  ON CONFLICT (dedupe_key) DO NOTHING;
  -- REL-06: engine_event rules cannot filter on subject severity (the
  -- conditions tree is register-only), so a critical alarm also emits
  -- its own event; the starter work-order rule listens to that event
  -- only and never fires for a non-critical alarm.
  IF lower(coalesce(r.severity, '')) = 'critical' AND r.restored_at IS NULL THEN
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('om-oss:alarm-critical:' || occ, 'om_oss', 'alarm_critical', subj,
            public.automation_event_subject_key(subj, 'om-oss:alarm-critical:' || occ))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  auto_ticket := public.om_ticket_from_alarm(r.id);
  SELECT * INTO r FROM public.om_noc_events WHERE id = r.id;
  RETURN to_jsonb(r) || jsonb_build_object('auto_ticket', auto_ticket,
    'can_execute', false);
END $$;

DO $$ BEGIN
  IF to_regclass('public.automation_event_coverage_registry') IS NOT NULL THEN
    UPDATE public.automation_event_coverage_registry
       SET events = ARRAY(SELECT DISTINCT unnest(events || ARRAY['alarm_critical', 'alarm_restored'])),
           emitter_ref = 'om_oss_alarm_ingest door (999751/12840/12890)', updated_at = now()
     WHERE source = 'om_oss';
    UPDATE public.automation_event_coverage_registry
       SET events = ARRAY(SELECT DISTINCT unnest(events || ARRAY['sla_at_risk'])), updated_at = now()
     WHERE source = 'om_operations';
  END IF;
  IF to_regclass('public.automation_flows') IS NOT NULL THEN
    UPDATE public.automation_flows
       SET trigger = '{"kind":"engine_event","source":"om_oss","event":"alarm_critical"}'::jsonb,
           conditions = NULL, updated_at = now()
     WHERE code = 'om-alarm-critical-work-order';
  END IF;
END $$;

-- REL-13: migrate the legacy om_tickets register into the one model --
-- one corrective_work_orders record of truth plus its om_tickets SLA
-- envelope per current register record, deduped by source_ref marker,
-- then the register stays disabled. Records without a region cannot
-- form an envelope; they are counted in the audit row, never dropped
-- silently and never invented a region.
DO $$ DECLARE r record; eid uuid; rid uuid; who uuid; migrated int := 0; skipped int := 0;
  d public.register_definitions%ROWTYPE;
BEGIN
  IF to_regclass('public.register_records') IS NULL
     OR to_regclass('public.register_definitions') IS NULL THEN RETURN; END IF;
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'corrective_work_orders' AND is_active;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT id INTO who FROM public.users
   WHERE status = 'active' AND deleted_at IS NULL ORDER BY created_at LIMIT 1;
  FOR r IN SELECT * FROM public.register_records
            WHERE register_key = 'om_tickets' AND is_current AND state <> 'voided'
            ORDER BY created_at, entity_id LOOP
    IF r.region_id IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.om_tickets
                WHERE source_ref = 'om-tickets-register:' || r.entity_id::text) THEN
      CONTINUE;
    END IF;
    eid := gen_random_uuid();
    INSERT INTO public.register_records
      (entity_id, register_key, site_id, region_id, is_global, is_current, state,
       current_level, levels_required, data, custom, created_by,
       level_opened_at, source)
    VALUES (eid, 'corrective_work_orders', r.site_id, r.region_id,
      r.site_id IS NULL, true, 'entry', 1, d.approval_levels,
      coalesce(r.data, '{}'::jsonb) || jsonb_build_object(
        'title', coalesce(nullif(r.data ->> 'title', ''), 'Migrated O&M ticket'),
        'status', coalesce(nullif(r.data ->> 'status', ''), 'Reported'),
        'source', 'om_tickets_register_migration'),
      jsonb_build_object('om_tickets_register', jsonb_build_object(
        'entity_id', r.entity_id::text, 'migrated_at', now())),
      coalesce(r.created_by, who), now(), 'automation')
    RETURNING id INTO rid;
    INSERT INTO public.om_tickets
      (source_ref, region_id, site_id, severity, status, opened_at, priority,
       work_type, work_order_record_id, title, description)
    VALUES ('om-tickets-register:' || r.entity_id::text, r.region_id, r.site_id,
      CASE upper(coalesce(r.data ->> 'priority', 'P3'))
        WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high'
        WHEN 'P4' THEN 'low' ELSE 'medium' END,
      CASE lower(regexp_replace(coalesce(r.data ->> 'status', ''), '[\s_-]+', '', 'g'))
        WHEN 'closed' THEN 'closed' WHEN 'cancelled' THEN 'cancelled'
        WHEN 'resolved' THEN 'resolved' WHEN 'inprogress' THEN 'in_progress'
        WHEN 'assigned' THEN 'in_progress' ELSE 'open' END,
      coalesce(r.created_at, now()),
      CASE WHEN upper(coalesce(r.data ->> 'priority', '')) IN ('P1','P2','P3','P4')
           THEN upper(r.data ->> 'priority') ELSE 'P3' END,
      'fault', rid,
      left(coalesce(nullif(r.data ->> 'title', ''), 'Migrated O&M ticket'), 300),
      nullif(r.data ->> 'description', ''))
    ON CONFLICT (source_ref) DO NOTHING;
    migrated := migrated + 1;
  END LOOP;
  UPDATE public.register_definitions SET enabled = false
   WHERE register_key = 'om_tickets';
  IF migrated > 0 OR skipped > 0 THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('om_tickets_register_migrated', 'register', 'om_tickets',
      jsonb_build_object('migrated', migrated, 'skipped_no_region', skipped,
        'can_execute', false),
      'REL-13 (12890): legacy om_tickets register records migrated to corrective_work_orders + om_tickets envelopes; register disabled.');
  END IF;
END $$;

-- REL-11/12: om.fac (sibling carrier key) gets its O&M tab screen and
-- typed properties wherever it already exists; 12894 does the same on
-- its own carrier so either merge order ends with the screen set.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  UPDATE public.settings_registry
     SET screen = '/admin/settings/om/handover-dlp', group_name = 'om',
         editor = coalesce(editor, '{}'::jsonb)
           || jsonb_build_object('control', 'om', 'section', 'om/handover-dlp'),
         validation = coalesce(validation, '{}'::jsonb) || jsonb_build_object(
           'properties', jsonb_build_object(
             'enabled', jsonb_build_object('type','boolean','label_en','Enabled','label_ar','مفعّل'),
             'labour_rate_per_hour', jsonb_build_object('type','number','min',0,'label_en','Labour rate per hour','label_ar','أجرة ساعة العمل'),
             'vendor_sla_deduction_pct', jsonb_build_object('type','number','min',0,'max',100,'label_en','Vendor SLA deduction %','label_ar','نسبة خصم اتفاقية خدمة المورّد'))),
         updated_at = now()
   WHERE key = 'om.fac';
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_ptw_transition(jsonb)', 'om_ptw_expiry_sweep()',
      'om_permits_daily_tick()', 'om_oss_alarm_ingest(jsonb)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

$t12890body$;
END $t12890$;
