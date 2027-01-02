-- Wave 0 LINK-04: approving a register record that is the source of an
-- open workflow task broke whenever the automation Transition switch
-- was on. The 999608 trigger declared a variable named code and then
-- joined task_definitions on d.code = code, which PL/pgSQL cannot
-- resolve, so the approval transaction failed; it also ignored the
-- data_in and date_field conditions of register_task_sources and
-- closed the task by writing state = 'approved' directly, bypassing
-- the register door that approves the task documents and unlocks the
-- successors.
--
-- This migration replaces the trigger function with an original body
-- that keeps the same contract (approved record, no task linked yet,
-- Transition switch on) and then:
--   1. walks the active register_task_sources rows for the register
--      in sort order and keeps the first one the record truly matches
--      through the existing reg_source_matches door (data_eq, data_in
--      and the source date field all apply);
--   2. links the earliest still-open task of that code on the site
--      (idempotent: an already linked record is left alone, and the
--      link update only lands while task_id is still empty);
--   3. closes a single-level task only through the existing
--      reg_complete_task door, so documents, the workflow step, the
--      audit row and successor unlocking stay the door's business;
--      a multi-level task is linked and left for its human levels.
-- Failure is fail-closed: any error inside the link/close work is
-- re-raised as a structured error (SQLSTATE preserved, JSON DETAIL
-- naming the record, register and task code) and the approval
-- transaction rolls back with it. Nothing is swallowed, and no
-- durable in-transaction log row is claimed, because such a row would
-- roll back with the approval; the caller sees the error and the
-- job/API failure logging records it outside this transaction.
CREATE OR REPLACE FUNCTION public.register_approval_task_link_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $link04$
DECLARE
  src record;
  task_row public.task_instances%ROWTYPE;
  unlocked uuid[] := ARRAY[]::uuid[];
  closed boolean := false;
  v_state text;
  v_message text;
BEGIN
  IF NEW.state <> 'approved' OR NEW.task_id IS NOT NULL OR NEW.site_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF to_regclass('public.register_task_sources') IS NULL
     OR to_regclass('public.task_instances') IS NULL
     OR to_regprocedure('public.reg_source_matches(uuid,text)') IS NULL
     OR to_regprocedure('public.reg_complete_task(uuid,uuid,boolean,boolean)') IS NULL THEN
    RETURN NEW;
  END IF;
  IF to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
     OR NOT public.automation_orchestration_enabled('transition') THEN
    RETURN NEW;
  END IF;

  BEGIN
    FOR src IN
      SELECT s.task_code
        FROM public.register_task_sources s
       WHERE s.register_key = NEW.register_key AND s.is_active
       ORDER BY s.sort_order, s.task_code
    LOOP
      IF NOT public.reg_source_matches(NEW.id, src.task_code) THEN
        CONTINUE;
      END IF;
      SELECT t.* INTO task_row
        FROM public.task_instances t
        JOIN public.task_definitions d
          ON d.id = t.task_def_id AND d.code = src.task_code
       WHERE t.site_id = NEW.site_id
         AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
       ORDER BY t.created_at, t.id
       LIMIT 1
       FOR UPDATE OF t;
      IF task_row.id IS NULL THEN
        CONTINUE;
      END IF;

      UPDATE public.register_records
         SET task_id = task_row.id, updated_at = now()
       WHERE id = NEW.id AND task_id IS NULL;
      IF NOT FOUND THEN
        RETURN NEW;
      END IF;

      IF coalesce(task_row.levels_required, 1) <= 1 THEN
        unlocked := public.reg_complete_task(NEW.id, public.app_actor(), false, false);
        SELECT t.state INTO v_state FROM public.task_instances t WHERE t.id = task_row.id;
        closed := v_state = 'approved';
      END IF;

      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('register_approval_task_linked', 'register_record', NEW.entity_id::text,
        jsonb_build_object('task_id', task_row.id, 'task_code', src.task_code,
          'closed', closed,
          'multi_level', coalesce(task_row.levels_required, 1) > 1,
          'unlocked_successors', coalesce(array_length(unlocked, 1), 0),
          'can_execute', false),
        'Wave 0 LINK-04: approval auto-linked the open workflow task through the register door.');
      RETURN NEW;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    RAISE EXCEPTION USING
      ERRCODE = v_state,
      MESSAGE = 'register approval task link failed: ' || v_message,
      DETAIL = jsonb_build_object(
        'code', 'register_approval_task_link_failed',
        'register_key', NEW.register_key,
        'record_id', NEW.id,
        'entity_id', NEW.entity_id,
        'site_id', NEW.site_id,
        'can_execute', false)::text;
  END;
  RETURN NEW;
END
$link04$;

-- The trigger itself is unchanged (999608 created it); re-assert it so
-- an upgraded database that lost it converges, and keep the door
-- posture: owner sham_definer when present, no PUBLIC execute.
DO $link04_trigger$
BEGIN
  IF to_regclass('public.register_records') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'register_approval_task_link_trg'
                        AND NOT tgisinternal) THEN
    CREATE TRIGGER register_approval_task_link_trg
      AFTER UPDATE OF state ON public.register_records
      FOR EACH ROW WHEN (NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved')
      EXECUTE FUNCTION public.register_approval_task_link_trg();
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.register_approval_task_link_trg() OWNER TO sham_definer;
  END IF;
  REVOKE ALL ON FUNCTION public.register_approval_task_link_trg() FROM PUBLIC;
END
$link04_trigger$;
