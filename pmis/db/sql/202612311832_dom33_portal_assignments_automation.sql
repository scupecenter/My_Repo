-- 202612311832_dom33_portal_assignments_automation (DOM-33): portal tasks can
-- be assigned and date proposals decided from internal screens (web), and
-- automation creates the assignment when a PO / field assignment for a
-- company with portal members is approved, locks it when the PO closes
-- (portal.auto_freeze_on_po_close), honouring portal.unlock_trigger.
-- Proposal SLA reminder list for proposals older than the SLA. Mirror same.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('portal.proposal_sla_hours', '48'::jsonb,
   'Hours after which a pending contractor date proposal is reminded (DOM-33).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.portal_auto_assignment_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  enabled boolean; freeze boolean; trig text; m record; days int := 90;
BEGIN
  IF NEW.register_key NOT IN ('procurement','field_assignments') THEN RETURN NEW; END IF;
  IF NEW.external_party_id IS NULL THEN RETURN NEW; END IF;
  SELECT coalesce((SELECT (value)::boolean FROM public.settings WHERE key='portal.enabled'), false)
    INTO enabled;
  IF NOT enabled THEN RETURN NEW; END IF;
  IF NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved' AND NEW.is_current THEN
    SELECT coalesce((SELECT value #>> '{}' FROM public.settings WHERE key='portal.unlock_trigger'),'manual')
      INTO trig;
    -- po_issued/ipc_paid unlock on the order; manual still records the
    -- assignment as pending so the member sees it once work starts.
    FOR m IN SELECT user_id FROM public.external_portal_members
              WHERE party_id = NEW.external_party_id AND status = 'active' LOOP
      INSERT INTO public.external_assignments
        (user_id, party_id, procurement_record_id, state, valid_from, valid_to, created_by)
      VALUES (m.user_id, NEW.external_party_id, NEW.entity_id, 'pending', now(),
              now() + make_interval(days => days), public.app_actor())
      ON CONFLICT DO NOTHING;
    END LOOP;
    INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
    VALUES (NEW.external_party_id, public.app_actor(), 'auto_assignment',
      jsonb_build_object('register_key',NEW.register_key,'entity_id',NEW.entity_id,'unlock_trigger',trig));
  END IF;
  IF NEW.state IN ('closed','voided','cancelled') AND OLD.state IS DISTINCT FROM NEW.state THEN
    SELECT coalesce((SELECT (value)::boolean FROM public.settings
                      WHERE key='portal.auto_freeze_on_po_close'), false) INTO freeze;
    IF freeze THEN
      UPDATE public.external_assignments
         SET state='locked', locked_at=now(), lock_reason='PO closed (auto-freeze)', updated_at=now()
       WHERE procurement_record_id = NEW.entity_id AND state IN ('pending','open');
      INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
      VALUES (NEW.external_party_id, public.app_actor(), 'auto_freeze_po_close',
        jsonb_build_object('entity_id',NEW.entity_id));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS portal_auto_assignment_trg ON public.register_records;
CREATE TRIGGER portal_auto_assignment_trg
  AFTER UPDATE OF state ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.portal_auto_assignment_trg();

CREATE OR REPLACE FUNCTION public.portal_proposal_reminders() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sla int;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce((SELECT (value)::int FROM public.settings WHERE key='portal.proposal_sla_hours'),48)
    INTO sla;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',r.id,'task_id',r.task_id,'party_id',r.party_id,'created_at',r.created_at,
      'age_hours', round(extract(epoch FROM (now()-r.created_at))/3600)::int,'sla_hours',sla)
      ORDER BY r.created_at)
    FROM public.external_portal_date_requests r
    WHERE r.status='pending' AND r.created_at < now() - make_interval(hours => sla)),'[]'::jsonb);
END $$;
DO $$
DECLARE r text;
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.portal_proposal_reminders() FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.portal_proposal_reminders() TO %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.portal_proposal_reminders() OWNER TO sham_definer';
  END IF;
END $$;

-- DOM-33 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['portal_auto_assignment_trg','portal_proposal_reminders'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['portal_proposal_reminders'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
