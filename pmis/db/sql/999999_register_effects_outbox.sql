-- 999999_register_effects_outbox (items 173-177, owner decision 2026-12-25):
-- post-approval register effects ride the ONE existing transactional Outbox
-- (automation_event_outbox, 4297/4298). No new table, engine or queue.
--   tenders approved + status Awarded      -> draft pmo_contracts row
--   acceptance_tests approved + result Fail -> quality snag entry draft
--   warranty_dlp approved + claim Raised/Accepted -> corrective_work_orders entry draft
--   site_daily_reports approved + actual_progress -> pmo_evm_periods earned value
-- link_triggers stay manual/suggestive only: they propose, a human applies;
-- nothing here makes them write automatically.
-- Activation is the existing automation.orchestration switches
-- (enabled + event_intake + outbox, all OFF by default); while off the
-- occurrence waits in the Outbox and nothing is created. Targets are entry
-- drafts / draft contracts for human completion, never approved in place.
-- Idempotency is two-layer: the Outbox dedupe_key, plus a natural key in
-- every target (contract_ref, snag code, wo_no, control account + period).
-- Mirror: apps/api/prisma/migrations/999999_register_effects_outbox/migration.sql
-- (kept byte-identical).

CREATE OR REPLACE FUNCTION public.register_effect_code(p_register_key text, p_data jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_register_key = 'tenders' AND p_data ->> 'status' = 'Awarded' THEN 'tenders_contract'
    WHEN p_register_key = 'acceptance_tests' AND p_data ->> 'result' = 'Fail' THEN 'acceptance_snag'
    WHEN p_register_key = 'warranty_dlp' AND p_data ->> 'claim_status' IN ('Raised', 'Accepted') THEN 'warranty_cwo'
    WHEN p_register_key = 'site_daily_reports'
         AND coalesce(p_data ->> 'actual_progress', '') ~ '^[0-9]+(\.[0-9]+)?$'
         AND coalesce(nullif(btrim(p_data ->> 'task_code'), ''), '') <> '' THEN 'daily_evm'
    ELSE NULL END
$$;

CREATE OR REPLACE FUNCTION public.register_effect_apply(p_subject jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  src public.register_records; effect text := p_subject ->> 'effect';
  target_id uuid; acct public.pmo_evm_control_accounts; ev numeric;
BEGIN
  SELECT * INTO src FROM public.register_records
   WHERE id = nullif(p_subject ->> 'record_id', '')::uuid;
  IF NOT FOUND OR src.state <> 'approved' OR NOT src.is_current
     OR public.register_effect_code(src.register_key, src.data) IS DISTINCT FROM effect THEN
    RETURN jsonb_build_object('status', 'skipped', 'effect', effect);
  END IF;

  IF effect = 'tenders_contract' AND to_regclass('public.pmo_contracts') IS NOT NULL THEN
    INSERT INTO public.pmo_contracts (contract_ref, title_en, contractor_record_id, contract_value, award_date, state, created_by, updated_by)
    VALUES ('TND-' || coalesce(nullif(btrim(src.data ->> 'tender_no'), ''), left(src.entity_id::text, 8)),
            coalesce(nullif(btrim(src.data ->> 'title'), ''), 'Tender ' || coalesce(src.data ->> 'tender_no', '')),
            CASE WHEN coalesce(src.data ->> 'awarded_contractor_record_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                 THEN (src.data ->> 'awarded_contractor_record_id')::uuid END,
            CASE WHEN coalesce(src.data ->> 'award_value', '') ~ '^[0-9]+(\.[0-9]+)?$'
                 THEN (src.data ->> 'award_value')::numeric ELSE 0 END,
            CASE WHEN coalesce(src.data ->> 'award_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                 THEN (src.data ->> 'award_date')::date END,
            'draft', src.created_by, src.created_by)
    ON CONFLICT (contract_ref) DO NOTHING
    RETURNING id INTO target_id;

  ELSIF effect = 'acceptance_snag' THEN
    IF coalesce(src.data ->> 'snag_record_id', '') = ''
       AND NOT EXISTS (SELECT 1 FROM public.register_records q
                        WHERE q.register_key = 'quality' AND q.record_type = 'snag'
                          AND q.data ->> 'source_entity_id' = src.entity_id::text
                          AND q.state <> 'voided') THEN
      INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
      VALUES (gen_random_uuid(), 'quality', 'snag', src.site_id, src.region_id, src.is_global, true, 'entry', NULL,
              jsonb_build_object('code', 'SNAG-' || coalesce(nullif(btrim(src.data ->> 'test_no'), ''), left(src.entity_id::text, 8)),
                                 'name', 'Snag from failed acceptance test ' || coalesce(src.data ->> 'test_no', ''),
                                 'source_register', 'acceptance_tests',
                                 'source_entity_id', src.entity_id::text,
                                 'contractor_record_id', src.data -> 'contractor_record_id'),
              'automation')
      RETURNING id INTO target_id;
    END IF;

  ELSIF effect = 'warranty_cwo' THEN
    IF NOT EXISTS (SELECT 1 FROM public.register_records c
                    WHERE c.register_key = 'corrective_work_orders'
                      AND c.data ->> 'source_entity_id' = src.entity_id::text
                      AND c.data ->> 'source_claim_ref' IS NOT DISTINCT FROM src.data ->> 'claim_ref'
                      AND c.state <> 'voided') THEN
      INSERT INTO public.register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, created_by, data, source)
      VALUES (gen_random_uuid(), 'corrective_work_orders', src.site_id, src.region_id, src.is_global, true, 'entry', NULL,
              jsonb_build_object('wo_no', 'CWO-W-' || left(src.entity_id::text, 8),
                                 'title', 'Warranty claim ' || coalesce(nullif(btrim(src.data ->> 'claim_ref'), ''), left(src.entity_id::text, 8)),
                                 'source', 'Defect', 'priority', 'Medium', 'status', 'Reported',
                                 'reported_date', CASE WHEN coalesce(src.data ->> 'claim_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                                                       THEN src.data ->> 'claim_date' ELSE to_char(current_date, 'YYYY-MM-DD') END,
                                 'contractor_record_id', src.data -> 'contractor_record_id',
                                 'source_register', 'warranty_dlp',
                                 'source_entity_id', src.entity_id::text,
                                 'source_claim_ref', src.data ->> 'claim_ref'),
              'automation')
      RETURNING id INTO target_id;
    END IF;

  ELSIF effect = 'daily_evm' AND to_regclass('public.pmo_evm_periods') IS NOT NULL
        AND coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings
                       WHERE key = 'pmo.evm.control_accounts'), false) THEN
    SELECT * INTO acct FROM public.pmo_evm_control_accounts
     WHERE removed_at IS NULL AND status = 'open'
       AND (code = btrim(src.data ->> 'task_code') OR wbs_code = btrim(src.data ->> 'task_code'))
     ORDER BY (code = btrim(src.data ->> 'task_code')) DESC LIMIT 1;
    IF FOUND AND coalesce(src.created_by, public.app_actor()) IS NOT NULL
       AND coalesce(src.data ->> 'report_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      ev := round(acct.budget_at_completion * least((src.data ->> 'actual_progress')::numeric, 100) / 100, 2);
      INSERT INTO public.pmo_evm_periods (control_account_id, period_label, planned_value, earned_value, actual_cost, reported_by)
      VALUES (acct.id, src.data ->> 'report_date', 0, ev, 0, coalesce(src.created_by, public.app_actor()))
      ON CONFLICT (control_account_id, period_label) WHERE removed_at IS NULL DO NOTHING
      RETURNING id INTO target_id;
    END IF;
  END IF;

  IF target_id IS NOT NULL THEN
    -- log_audit_write requires a signed-in actor: present on the inline
    -- drain inside the approver's transaction, absent when the daily job
    -- drains (via='job', no user), where it raised 'no signed-in actor'
    -- and rolled the whole drain back. Audit through the one door when
    -- an actor exists; in job context write the same row directly as
    -- this definer (pmis_definer holds INSERT on audit_log, 0045), with
    -- actor_id NULL -- the job, not a person, created the target -- and
    -- the fill trigger stamps via/job_name/module from the signed job
    -- context. Same action, entity, after and reason either way.
    IF public.app_actor() IS NOT NULL THEN
      PERFORM public.log_audit_write('register_effect_' || effect, 'register_record', src.entity_id::text,
        NULL, jsonb_build_object('effect', effect, 'target_id', target_id), 'post-approval register effect via Outbox');
    ELSE
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('register_effect_' || effect, 'register_record', src.entity_id::text,
              jsonb_build_object('effect', effect, 'target_id', target_id),
              'post-approval register effect via Outbox');
    END IF;
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN target_id IS NULL THEN 'duplicate_or_skipped' ELSE 'created' END,
                            'effect', effect, 'target_id', target_id);
END $$;

CREATE OR REPLACE FUNCTION public.register_effect_enqueue_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE effect text; dedupe text; subj jsonb;
BEGIN
  IF NEW.state <> 'approved' OR NOT NEW.is_current THEN RETURN NEW; END IF;
  effect := public.register_effect_code(NEW.register_key, NEW.data);
  IF effect IS NULL THEN RETURN NEW; END IF;
  dedupe := 'register-effect:' || effect || ':' || NEW.entity_id::text
            || CASE WHEN effect = 'warranty_cwo'
                    THEN ':' || coalesce(nullif(btrim(NEW.data ->> 'claim_ref'), ''), 'claim') ELSE '' END;
  subj := jsonb_build_object('effect', effect, 'register_key', NEW.register_key,
                             'entity_id', NEW.entity_id, 'record_id', NEW.id,
                             'occurrence_key', dedupe);
  -- subject_key is NOT NULL since 4298 (defined order, head-of-line per
  -- subject): stamp it through the one canonical helper, as the intake
  -- door does, so register effects order per source record.
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (dedupe, 'register_effect', 'record_approved', subj,
          public.automation_event_subject_key(subj, dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF public.automation_orchestration_enabled('event_intake')
     AND public.automation_orchestration_enabled('outbox') THEN
    PERFORM set_config('app.automation_emit', '1', true);
    PERFORM public.automation_outbox_drain();
  END IF;
  RETURN NEW;
END $$;

-- The existing drain is the consumer: when it marks a register_effect row
-- done, the effect applies in the same transaction; a failure rolls the
-- done-mark back, so the row stays pending for the next drain.
CREATE OR REPLACE FUNCTION public.register_effect_consume_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.register_effect_apply(NEW.subject);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS zz_register_effect_enqueue ON public.register_records;
CREATE TRIGGER zz_register_effect_enqueue
  AFTER INSERT OR UPDATE OF state, data ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.register_effect_enqueue_trg();

DROP TRIGGER IF EXISTS zz_register_effect_consume ON public.automation_event_outbox;
CREATE TRIGGER zz_register_effect_consume
  AFTER UPDATE OF status ON public.automation_event_outbox
  FOR EACH ROW WHEN (OLD.status = 'pending' AND NEW.status = 'done' AND NEW.source = 'register_effect')
  EXECUTE FUNCTION public.register_effect_consume_trg();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_effect_code(text,jsonb)', 'register_effect_apply(jsonb)',
                           'register_effect_enqueue_trg()', 'register_effect_consume_trg()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('register_effects_outbox_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999999, 'note', 'Post-approval register effects via the existing Outbox; link_triggers stay manual/suggestive.'),
        'Items 173-177: tenders->contract, acceptance failed->snag, warranty->CWO, daily->EVM through automation_event_outbox, off by default.');
