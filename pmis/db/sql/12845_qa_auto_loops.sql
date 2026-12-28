-- 12845_qa_auto_loops: AUTO-15 on carrier #4448.
-- cwo_closes_defect: an approved corrective work order whose status is
-- Closed/Verified with an independent verifier (verifier_ref differs
-- from executor_ref/assignee) opens a new version of the linked quality
-- record at ncr_status 'Pending verification' -- or 'Closed' when
-- quality.auto_close_on_verified is on. Without verifier evidence
-- nothing closes.
-- Quality approved -> corrective draft for every configured severity
-- (corrective_severities, default all) behind corrective_draft_enabled
-- OFF; escalation severities stay critical-only and keep the 999713
-- chain. The snags table emits quality.snag_created/updated/closed
-- through automation_emit_event (one emitter; the register snag.*
-- pattern of #4526 is not duplicated here).
-- Settings live in governance.qa_escalation (new keys OFF) and the
-- qa_escalation screen section reads/writes that key.
-- Byte order runs 12845 before 999713 on a fresh install: guarded body,
-- same final doors appended to 999713.
-- Mirror: db/sql/12845_qa_auto_loops.sql (byte-identical).
DO $b12845$ BEGIN
  IF to_regclass('public.register_records') IS NULL OR to_regclass('public.settings') IS NULL OR to_regclass('public.register_definitions') IS NULL THEN RETURN; END IF;
  EXECUTE $b12845body$
SELECT set_config('app.region_ids', '*', true);

-- Settings reader replacement: corrective draft + auto-close keys, OFF.
CREATE OR REPLACE FUNCTION public.qa_escalation_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((v -> 'enabled') = 'true'::jsonb, false),
    'critical_severities', CASE WHEN jsonb_typeof(v -> 'critical_severities') = 'array'
                                 THEN v -> 'critical_severities' ELSE '["critical"]'::jsonb END,
    'create_corrective_work_order', CASE WHEN v ? 'create_corrective_work_order'
                                 THEN coalesce((v -> 'create_corrective_work_order') = 'true'::jsonb, false)
                                 ELSE true END,
    'escalate_role', coalesce(nullif(btrim(v ->> 'escalate_role'), ''), 'QA_ASSURANCE'),
    'fallback_roles', CASE WHEN jsonb_typeof(v -> 'fallback_roles') = 'array'
                                 THEN v -> 'fallback_roles'
                                 ELSE '["PROJECT_ASSURANCE", "QUALITY_MANAGER"]'::jsonb END,
    'corrective_draft_enabled', coalesce((v -> 'corrective_draft_enabled') = 'true'::jsonb, false),
    'corrective_severities', CASE WHEN jsonb_typeof(v -> 'corrective_severities') = 'array'
                                 THEN v -> 'corrective_severities'
                                 ELSE '["critical","high","medium","low"]'::jsonb END,
    'auto_close_on_verified', coalesce((v -> 'auto_close_on_verified') = 'true'::jsonb, false),
    'can_execute', false)
  FROM (SELECT (SELECT value FROM public.settings WHERE key = 'governance.qa_escalation') AS v) s
$$;
UPDATE public.settings_registry
   SET default_value = coalesce(default_value, '{}'::jsonb) || jsonb_build_object(
         'corrective_draft_enabled', false,
         'corrective_severities', '["critical","high","medium","low"]'::jsonb,
         'auto_close_on_verified', false),
       screen = '/settings/qa-escalation',
       updated_at = now()
 WHERE key = 'governance.qa_escalation'
   AND to_regclass('public.settings_registry') IS NOT NULL;

CREATE OR REPLACE FUNCTION public.qa_corrective_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE gov jsonb := public.qa_escalation_settings(); base jsonb;
BEGIN
  base := jsonb_build_object(
           'enabled', false, 'severities', jsonb_build_array('CRITICAL'),
           'record_types', jsonb_build_array('ncr', 'snag'),
           'escalate_to_committee', true, 'notify_qa', true,
           'qa_role', 'QA_ASSURANCE')
         || coalesce((SELECT d.rules -> 'corrective_escalation' FROM public.register_definitions d
                       WHERE d.register_key = 'quality'
                         AND jsonb_typeof(d.rules -> 'corrective_escalation') = 'object'), '{}'::jsonb);
  RETURN base || jsonb_build_object(
    'enabled', (gov ->> 'enabled')::boolean,
    'severities', gov -> 'critical_severities',
    'create_corrective_work_order', (gov ->> 'create_corrective_work_order')::boolean,
    'qa_role', gov ->> 'escalate_role',
    'fallback_roles', gov -> 'fallback_roles',
    'corrective_draft_enabled', (gov ->> 'corrective_draft_enabled')::boolean,
    'corrective_severities', gov -> 'corrective_severities',
    'auto_close_on_verified',
      coalesce((gov ->> 'auto_close_on_verified')::boolean, false)
      OR coalesce((base ->> 'auto_close_on_verified')::boolean, false),
    'can_execute', false);
END $$;

-- Quality approved -> corrective draft, every configured severity.
-- Escalation severities keep the 999713 chain (which also creates the
-- draft); this door only adds the non-escalation severities, deduped by
-- the same qa_source_key.
CREATE OR REPLACE FUNCTION public.qa_corrective_draft_ensure(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.qa_corrective_settings();
  src public.register_records%ROWTYPE; wo public.register_records%ROWTYPE;
  sev text; qa_key text;
BEGIN
  SELECT * INTO src FROM public.register_records
   WHERE id = p_record OR entity_id = p_record
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce((cfg ->> 'corrective_draft_enabled')::boolean, false) THEN
    RETURN jsonb_build_object('created', false, 'skipped', 'corrective_draft_off',
      'can_execute', false);
  END IF;
  IF src.register_key <> 'quality' OR src.state <> 'approved' THEN
    RETURN jsonb_build_object('created', false, 'skipped', 'not_approved_quality',
      'can_execute', false);
  END IF;
  sev := lower(btrim(coalesce(src.data ->> 'severity', '')));
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(cfg -> 'corrective_severities') = 'array'
                        THEN cfg -> 'corrective_severities'
                        ELSE '["critical","high","medium","low"]'::jsonb END) x
                  WHERE lower(btrim(x)) = sev) THEN
    RETURN jsonb_build_object('created', false, 'skipped', 'severity_not_configured',
      'severity', sev, 'can_execute', false);
  END IF;
  IF lower(coalesce(src.data ->> 'ncr_status', src.data ->> 'status', ''))
       IN ('closed', 'verified', 'cancelled') THEN
    RETURN jsonb_build_object('created', false, 'skipped', 'closed',
      'can_execute', false);
  END IF;
  qa_key := 'qa-escalation:quality:' || src.entity_id::text;
  PERFORM pg_advisory_xact_lock(hashtextextended(qa_key, 0));
  SELECT * INTO wo FROM public.register_records x
   WHERE x.register_key = 'corrective_work_orders' AND x.state <> 'voided'
     AND (x.data ->> 'defect_record_id' = src.entity_id::text
          OR x.data ->> 'qa_source_key' = qa_key)
   ORDER BY x.created_at LIMIT 1;
  IF wo.id IS NOT NULL THEN
    RETURN jsonb_build_object('created', false, 'existing', wo.entity_id,
      'can_execute', false);
  END IF;
  INSERT INTO public.register_records
    (entity_id, register_key, record_type, site_id, region_id, is_global,
     is_current, state, created_by, data, custom, source)
  VALUES (gen_random_uuid(), 'corrective_work_orders', NULL, src.site_id,
     src.region_id, src.site_id IS NULL, true, 'entry', NULL,
     jsonb_build_object(
       'wo_no', 'CWO-' || coalesce(nullif(btrim(src.data ->> 'record_code'), ''),
                                    substr(src.entity_id::text, 1, 8)),
       'title', left('Corrective work: ' || coalesce(
         nullif(btrim(src.data ->> 'description'), ''),
         nullif(btrim(src.data ->> 'record_code'), ''),
         sev || ' ' || coalesce(src.record_type, 'quality') || ' record'), 300),
       'description', coalesce(src.data ->> 'description', ''),
       'work_type', 'Corrective', 'source', 'Defect',
       'priority', CASE sev WHEN 'critical' THEN 'Critical' WHEN 'high' THEN 'High'
                            WHEN 'low' THEN 'Low' ELSE 'Medium' END,
       'status', 'Reported', 'reported_date', current_date::text,
       'defect_record_id', src.entity_id::text, 'qa_source_key', qa_key,
       'remark', 'Generated from the approved ' || coalesce(src.record_type, 'quality')
                 || ' record (AUTO-15).'),
     jsonb_build_object('qa_auto', jsonb_build_object('dedupe', qa_key)),
     'automation')
  RETURNING * INTO wo;
  UPDATE public.register_records
     SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
           'corrective_work_order_id', wo.entity_id::text),
         updated_at = now()
   WHERE id = src.id AND coalesce(data ->> 'corrective_work_order_id', '') = '';
  RETURN jsonb_build_object('created', true, 'work_order_entity_id', wo.entity_id,
    'can_execute', false);
END $$;

-- CWO verified/closed by an independent verifier -> defect version.
CREATE OR REPLACE FUNCTION public.cwo_closes_defect(p_cwo uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.qa_corrective_settings();
  cwo public.register_records%ROWTYPE; q public.register_records%ROWTYPE;
  verifier text; executor text; auto_close boolean; new_state text;
  rid uuid; who uuid; marker text;
BEGIN
  SELECT * INTO cwo FROM public.register_records
   WHERE id = p_cwo OR entity_id = p_cwo
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cwo.register_key <> 'corrective_work_orders' OR cwo.state <> 'approved'
     OR lower(coalesce(cwo.data ->> 'status', '')) NOT IN ('closed', 'verified') THEN
    RETURN jsonb_build_object('closed', false, 'skipped', 'cwo_not_approved_closed',
      'can_execute', false);
  END IF;
  verifier := nullif(btrim(coalesce(cwo.data ->> 'verifier_ref',
    cwo.data ->> 'verified_by', cwo.data ->> 'verifier_id', '')), '');
  executor := nullif(btrim(coalesce(cwo.data ->> 'executor_ref',
    cwo.data ->> 'assignee_ref', cwo.data ->> 'executor_id',
    cwo.data ->> 'assigned_to', '')), '');
  IF verifier IS NULL OR (executor IS NOT NULL AND lower(verifier) = lower(executor)) THEN
    RETURN jsonb_build_object('closed', false,
      'skipped', 'independent_verifier_missing', 'can_execute', false);
  END IF;
  SELECT * INTO q FROM public.register_records x
   WHERE x.register_key = 'quality' AND x.state <> 'voided' AND x.is_current
     AND (x.entity_id::text = coalesce(cwo.data ->> 'defect_record_id', '')
          OR 'qa-escalation:quality:' || x.entity_id::text
             = coalesce(cwo.data ->> 'qa_source_key', ''))
   ORDER BY x.version_no DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('closed', false, 'skipped', 'defect_not_linked',
      'can_execute', false);
  END IF;
  marker := 'cwo-closes:' || cwo.entity_id::text || ':' || q.entity_id::text;
  PERFORM pg_advisory_xact_lock(hashtextextended(marker, 0));
  IF EXISTS (SELECT 1 FROM public.register_records x
              WHERE x.entity_id = q.entity_id
                AND x.custom -> 'qa_auto' ->> 'dedupe' = marker) THEN
    RETURN jsonb_build_object('closed', false, 'existing', q.entity_id,
      'can_execute', false);
  END IF;
  auto_close := coalesce((cfg ->> 'auto_close_on_verified')::boolean, false);
  new_state := CASE WHEN auto_close THEN 'approved' ELSE 'entry' END;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  INSERT INTO public.register_records
    (entity_id, register_key, record_type, site_id, region_id, is_global,
     is_current, state, current_level, levels_required, version_no, data,
     custom, created_by, approved_by, approved_at, level_opened_at, source)
  VALUES (q.entity_id, q.register_key, q.record_type, q.site_id, q.region_id,
     q.is_global, auto_close, new_state, 1, q.levels_required,
     q.version_no + 1,
     coalesce(q.data, '{}'::jsonb) || jsonb_build_object(
       'ncr_status', CASE WHEN auto_close THEN 'Closed'
                          ELSE 'Pending verification' END,
       'status', CASE WHEN auto_close THEN 'Closed'
                      ELSE 'Pending verification' END,
       'corrective_work_order_id', cwo.entity_id::text,
       'qa_escalation_state', CASE WHEN auto_close THEN 'closed_by_cwo'
                                   ELSE 'pending_verification' END),
     coalesce(q.custom, '{}'::jsonb) || jsonb_build_object(
       'qa_auto', jsonb_build_object('dedupe', marker,
         'cwo_entity_id', cwo.entity_id::text, 'verifier_ref', verifier)),
     who, CASE WHEN auto_close THEN who END,
     CASE WHEN auto_close THEN now() END, now(), 'automation')
  RETURNING id INTO rid;
  IF auto_close THEN
    UPDATE public.register_records SET is_current = false, updated_at = now()
     WHERE entity_id = q.entity_id AND id <> rid AND is_current;
  END IF;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, $3, false, false)'
      USING rid, who, new_state;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('cwo_closes_defect', 'register_record', q.entity_id::text,
    jsonb_build_object('cwo_entity_id', cwo.entity_id, 'auto_close', auto_close,
      'verifier_ref', verifier, 'can_execute', false),
    'AUTO-15 (12845): verified corrective work order moved the defect to '
    || CASE WHEN auto_close THEN 'Closed.' ELSE 'Pending verification.' END);
  RETURN jsonb_build_object('closed', auto_close,
    'pending_verification', NOT auto_close, 'quality_entity_id', q.entity_id,
    'version_id', rid, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.qa_auto_loops_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.register_key = 'quality' AND NEW.state = 'approved'
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'approved') THEN
    PERFORM public.qa_corrective_draft_ensure(NEW.entity_id);
  ELSIF NEW.register_key = 'corrective_work_orders' AND NEW.state = 'approved'
     AND lower(coalesce(NEW.data ->> 'status', '')) IN ('closed', 'verified')
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'approved'
          OR lower(coalesce(OLD.data ->> 'status', ''))
             IS DISTINCT FROM lower(coalesce(NEW.data ->> 'status', ''))) THEN
    PERFORM public.cwo_closes_defect(NEW.entity_id);
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_records') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'qa_auto_loops_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER qa_auto_loops_trg
      AFTER INSERT OR UPDATE OF state, data ON public.register_records
      FOR EACH ROW EXECUTE FUNCTION public.qa_auto_loops_trg();
  END IF;
END $$;

-- Snags table -> quality.snag_* through the one emit door.
CREATE OR REPLACE FUNCTION public.qa_snag_emit_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; subj jsonb; dedupe text; r jsonb := to_jsonb(NEW);
BEGIN
  ev := CASE WHEN TG_OP = 'INSERT' THEN 'quality.snag_created'
             WHEN lower(coalesce(r ->> 'status', '')) = 'closed'
               AND lower(coalesce(to_jsonb(OLD) ->> 'status', '')) <> 'closed'
               THEN 'quality.snag_closed'
             ELSE 'quality.snag_updated' END;
  dedupe := 'quality:' || ev || ':' || (r ->> 'id') || ':'
            || md5(r::text);
  subj := jsonb_build_object('snag_id', r ->> 'id', 'site_id', r ->> 'site_id',
    'region_id', r ->> 'region_id', 'severity', r ->> 'severity',
    'status', r ->> 'status', 'scope', r ->> 'scope',
    'register_entity_id', r ->> 'register_entity_id',
    'occurrence_key', dedupe, 'can_execute', false);
  BEGIN
    IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
      PERFORM public.automation_emit_event('quality', ev, subj, dedupe);
    ELSE
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES (dedupe, 'quality', ev, subj,
              public.automation_event_subject_key(subj, dedupe))
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('quality_snag_emit_failed', 'snag', r ->> 'id',
      subj || jsonb_build_object('error', SQLERRM),
      'AUTO-15 (12845): snag emit failed; the write itself stands.');
  END;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.snags') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'qa_snag_emit_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER qa_snag_emit_trg
      AFTER INSERT OR UPDATE ON public.snags
      FOR EACH ROW EXECUTE FUNCTION public.qa_snag_emit_trg();
  END IF;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['qa_escalation_settings()', 'qa_corrective_settings()',
      'qa_corrective_draft_ensure(uuid)', 'cwo_closes_defect(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['qa_auto_loops_trg()', 'qa_snag_emit_trg()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;

$b12845body$;
END $b12845$;
