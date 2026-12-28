-- 12891_om_handover_legacy_drop: REL-23/11/12 tail closure on carrier #4466.
-- Byte order runs 12891 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/12891_om_handover_legacy_drop.sql (byte-identical).
DO $t12891$ BEGIN
  IF to_regclass('public.handover_batches') IS NULL OR to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  EXECUTE $t12891body$
SELECT set_config('app.region_ids', '*', true);

-- REL-23: the legacy handover doors are deleted, not merely refused.
-- The one state machine is the 999722 family on its carrier
-- (handover_batch_create_om / handover_item_decide_om /
-- handover_batch_finalize); the routes that called these doors are
-- removed from the API in the same carrier change.
DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_handover_batch_create(jsonb)',
      'om_handover_batch_decide(uuid,jsonb)',
      'om_handover_batch_decide(uuid,jsonb,boolean)',
      'om_handover_batch_confirm(uuid,text)',
      'om_handover_batch_get(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NOT NULL THEN
      EXECUTE format('DROP FUNCTION public.%s', f);
    END IF;
  END LOOP;
END $$;

-- Legacy statuses still map onto the canonical machine (idempotent;
-- 12822 mapped them, this covers rows written between carriers).
UPDATE public.handover_batches SET status = 'DECIDED', updated_at = now()
 WHERE status = 'CONFIRMED' AND trigger_type IN ('PAC', 'HOTO');
UPDATE public.handover_batches SET status = 'CLOSED', updated_at = now()
 WHERE status = 'CONFIRMED' AND trigger_type IN ('FAC', 'LEGACY_HOTO_BACKFILL');
UPDATE public.handover_batches SET status = 'OPEN', updated_at = now()
 WHERE status IN ('SUBMITTED_TO_OM', 'open');

-- REL-11/12: this carrier's keys keep their O&M tab screens and the
-- legacy DLP keys stay deprecated toward om.handover (one source),
-- re-asserted here so the final state does not depend on merge order.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  UPDATE public.settings_registry r
     SET screen = '/admin/settings/om/' || m.section, group_name = 'om',
         editor = coalesce(r.editor, '{}'::jsonb)
           || jsonb_build_object('control', 'om', 'section', 'om/' || m.section),
         updated_at = now()
    FROM (VALUES
      ('om.enabled','master'), ('om.hierarchy','master'),
      ('om.custody','handover-dlp'), ('om.roles','master'),
      ('om.default_transfer_trigger','handover-dlp'),
      ('om.default_dlp_months','handover-dlp'),
      ('om.dlp_expiry_alert_days','handover-dlp'),
      ('om.fac_requires_zero_critical_snags','handover-dlp'),
      ('om.auto_route_dlp_fault_to_contractor','operations-sla'),
      ('om.work_types_catalog','operations-sla'),
      ('om.cost_class_rules','metrics-tco'),
      ('om.workspace_default_by_role','workspace'),
      ('om.enable_customer_sites_hierarchy','master'),
      ('om.governance','master')
    ) AS m(key, section)
   WHERE r.key = m.key;
  UPDATE public.settings_registry
     SET validation = coalesce(validation, '{}'::jsonb)
           || jsonb_build_object('deprecated', true, 'canonical_key', 'om.handover'),
         updated_at = now()
   WHERE key IN ('om.default_dlp_months', 'om.dlp_expiry_alert_days');
END $$;

$t12891body$;
END $t12891$;
