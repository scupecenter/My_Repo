-- REL-23 (12822): retire the second handover flow. The 999722 family
-- (handover_batch_create_om / handover_item_decide_om /
-- handover_batch_finalize, OPEN -> DECIDED/CLOSED) is the one state
-- machine; the 999721 doors below now refuse with a pointer to it
-- instead of writing CONFIRMED batches the DLP tick never saw.
-- Legacy rows are mapped onto the canonical statuses. DLP months and
-- alert days read om.handover when that key exists (REL-12 one
-- source), falling back to the legacy keys only before 999722 lands.
-- Byte order runs 12822 before the O&M carriers on a fresh install:
-- the whole body is one guarded EXECUTE, a no-op until the carrier
-- tables exist (their source migration carries the same final doors).
DO $om12822$ BEGIN
  IF to_regclass('public.handover_batches') IS NULL OR to_regclass('public.settings') IS NULL OR to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  EXECUTE $om12822body$
SELECT set_config('app.migration', '12822', true);

UPDATE public.handover_batches SET status = 'DECIDED', updated_at = now()
 WHERE status = 'CONFIRMED' AND trigger_type IN ('PAC', 'HOTO');
UPDATE public.handover_batches SET status = 'CLOSED', updated_at = now()
 WHERE status = 'CONFIRMED' AND trigger_type IN ('FAC', 'LEGACY_HOTO_BACKFILL');
UPDATE public.handover_batches SET status = 'OPEN', updated_at = now()
 WHERE status IN ('SUBMITTED_TO_OM', 'open');
UPDATE public.handover_batches SET status = 'DECIDED', updated_at = now()
 WHERE status = 'decided';

CREATE OR REPLACE FUNCTION public.om_handover_batch_create(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
    'One handover flow only: create batches through handover_batch_create_om (POST /om/handover/batches).'));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.om_handover_batch_decide(p_batch uuid, p_decisions jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
    'One handover flow only: decide items through handover_item_decide_om.'));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.om_handover_batch_confirm(p_batch uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
    'One handover flow only: finalize through handover_batch_finalize so DLP alerts, dossier hash, zero-critical-snags and custody append all apply.'));
  RETURN NULL;
END $$;

-- om_core_cfg: DLP values from om.handover when present.
CREATE OR REPLACE FUNCTION public.om_core_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.om_cfg(); h jsonb;
BEGIN
  SELECT value INTO h FROM public.settings WHERE key = 'om.handover';
  RETURN jsonb_build_object(
    'enabled', coalesce((c ->> 'enabled')::boolean, false),
    'default_transfer_trigger', coalesce(nullif(c ->> 'default_transfer_trigger', ''), 'PAC'),
    'default_dlp_months', coalesce((h ->> 'dlp_months')::int,
                                   (c ->> 'default_dlp_months')::int, 12),
    'dlp_expiry_alert_days', coalesce(h -> 'dlp_alert_days',
                                      c -> 'dlp_expiry_alert_days', '[60,30,7]'::jsonb),
    'fac_requires_zero_critical_snags', coalesce((c ->> 'fac_requires_zero_critical_snags')::boolean, true),
    'auto_route_dlp_fault_to_contractor', coalesce((c ->> 'auto_route_dlp_fault_to_contractor')::boolean, false),
    'enable_customer_sites_hierarchy', coalesce((c ->> 'enable_customer_sites_hierarchy')::boolean, false),
    'version', coalesce((c ->> 'version')::int, 0));
END $$;

-- REL-11/12 registry: the 13 core keys get their om tab screens;
-- the two legacy DLP keys are marked deprecated toward om.handover.
UPDATE public.settings_registry r
   SET screen = '/admin/settings/om/' || m.section,
       editor = coalesce(r.editor, '{}'::jsonb)
         || jsonb_build_object('control', 'om', 'section', 'om/' || m.section),
       updated_at = now()
  FROM (VALUES
    ('om.enabled', 'master'), ('om.hierarchy', 'master'),
    ('om.custody', 'handover-dlp'), ('om.roles', 'master'),
    ('om.default_transfer_trigger', 'handover-dlp'),
    ('om.default_dlp_months', 'handover-dlp'),
    ('om.dlp_expiry_alert_days', 'handover-dlp'),
    ('om.fac_requires_zero_critical_snags', 'handover-dlp'),
    ('om.auto_route_dlp_fault_to_contractor', 'handover-dlp'),
    ('om.work_types_catalog', 'operations-sla'),
    ('om.cost_class_rules', 'metrics-tco'),
    ('om.workspace_default_by_role', 'workspace'),
    ('om.enable_customer_sites_hierarchy', 'master')
  ) AS m(key, section)
 WHERE r.key = m.key;
UPDATE public.settings_registry
   SET validation = coalesce(validation, '{}'::jsonb)
         || jsonb_build_object('deprecated', true, 'canonical_key', 'om.handover'),
       updated_at = now()
 WHERE key IN ('om.default_dlp_months', 'om.dlp_expiry_alert_days');

$om12822body$;
END $om12822$;
