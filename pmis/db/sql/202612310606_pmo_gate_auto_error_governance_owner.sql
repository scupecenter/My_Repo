-- 202612310606_pmo_gate_auto_error_governance_owner: PMO-03 + PMO-14 tail.
-- PMO-03: when kill_requires_manual_execution is off, auto-execute runs
-- under the deciding actor; pmo_gate_execution_complete still requires a
-- System Admin, so a non-admin decision stayed pending with the reason only
-- in the notify response. The queue now records automation_error durably
-- (trigger on insert, same transaction), and the pending row shows why it
-- is manual. Nothing executes without the admin door succeeding.
-- PMO-14: one owner per governance subject, as data: the owner-map door
-- names the owning surface; duplicate governance keys are marked retired in
-- the registry consumers declaration, pointing at the owner. Readiness and
-- gate assurance stay here; enforce_on_air is the pmo.readiness switch the
-- On-Air guard (12864) already reads.
-- Mirror: db/sql/202612310606_pmo_gate_auto_error_governance_owner.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.pmo_gate_execution_queue') IS NOT NULL THEN
    ALTER TABLE public.pmo_gate_execution_queue
      ADD COLUMN IF NOT EXISTS automation_error text;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_execution_auto_try()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE path_cfg jsonb;
BEGIN
  -- grant-gate: trigger-only internal function; it runs under the inserting
  -- session and the admin door pmo_gate_execution_complete enforces its own
  -- caller check, so a non-admin decision stays pending with the error recorded.
  SELECT value INTO path_cfg FROM public.settings WHERE key = 'pmo.path';
  IF coalesce((path_cfg -> 'gates' ->> 'kill_requires_manual_execution')::boolean, true) THEN
    RETURN NEW;
  END IF;
  BEGIN
    PERFORM public.pmo_gate_execution_complete(NEW.decision_id,
      'Auto-executed: kill_requires_manual_execution is off');
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.pmo_gate_execution_queue
       SET automation_error = left(SQLERRM, 500)
     WHERE decision_id = NEW.decision_id AND state = 'pending_manual';
  END;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF to_regclass('public.pmo_gate_execution_queue') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS pmo_gate_execution_auto_try ON public.pmo_gate_execution_queue;
    CREATE TRIGGER pmo_gate_execution_auto_try
      AFTER INSERT ON public.pmo_gate_execution_queue
      FOR EACH ROW EXECUTE FUNCTION public.pmo_gate_execution_auto_try();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_governance_owner_map_json()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('items', jsonb_build_array(
    jsonb_build_object('subject', 'business_case', 'owner', '/pmo/benefits', 'here', false),
    jsonb_build_object('subject', 'workforce', 'owner', '/pmo/allocation', 'here', false),
    jsonb_build_object('subject', 'reprioritization', 'owner', '/pmo/allocation', 'here', false),
    jsonb_build_object('subject', 'decisions', 'owner', '/steering', 'here', false),
    jsonb_build_object('subject', 'readiness', 'owner', '/pmo/gates', 'here', true),
    jsonb_build_object('subject', 'gate_assurance', 'owner', '/pmo/gates', 'here', true)))
$$;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry r
       SET consumers = coalesce(r.consumers, '[]'::jsonb)
             || jsonb_build_array(jsonb_build_object(
                  'name', 'retired_duplicate', 'context', 'global',
                  'owner', 'pmo_governance_owner_map_json', 'migration', 202612310606))
     WHERE r.key LIKE 'pmo.governance.%'
       AND (r.key LIKE '%business%' OR r.key LIKE '%workforce%'
            OR r.key LIKE '%repriorit%' OR r.key LIKE '%decision%')
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.consumers, '[]'::jsonb)) c
                        WHERE c ->> 'name' = 'retired_duplicate');
  END IF;
END $$;

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.pmo_governance_owner_map_json() FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_governance_owner_map_json() TO sham_app';
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.pmo_gate_execution_auto_try() FROM PUBLIC';
END $$;
