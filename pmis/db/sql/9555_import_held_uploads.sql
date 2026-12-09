-- 9555_import_held_uploads: the held uploads of the upload policy ask_authorized_uploader (spec pmis/docs/plans/specs/upload-policy-settings.md;
-- owner request relayed 2026-12-04). Additive. Stacked on 6050_ask_authorized_uploader (the setting value) and 1410_valid_rows_only.
-- Mirror: db/sql/9555_import_held_uploads.sql (kept identical to prisma/migrations/9555_import_held_uploads/migration.sql).
--
-- WHY. Under enforce, a Master upload whose rows would be refused is refused as a whole. Under ask_authorized_uploader the same upload is held
-- instead: the run, its file and its refusal report are kept, nothing is applied, and the holders of the existing import apply right decide.
--   1. import_held_uploads: one row per held upload (run, requester, state held/accepted/rejected/withdrawn, decider, decided_at, note). The
--      accept applies the run under accept_incomplete rules in the API (master-import.service.ts), the reject discards it with a note, the
--      requester can withdraw a held upload. No new role, permission key or grant: the decider is anyone who may apply a Master import today
--      (decision 4 of the spec), the requester manages only their own held uploads. Row security is enabled and forced
--      with a definer-only policy (rls_definer, 0930/1119 pattern): every read and write goes through the doors of 2.
--   2. Doors: import_held_uploads_json (list: deciders see every held upload, a requester sees their own in every state),
--      import_held_decide (accept or reject, deciders only, a required reason, an audit row), import_held_withdraw (requester only, held only).
--   3. Data reset (0152): a held upload is transient staging, cleared on a project data reset - import_held_uploads joins the reset list of
--      data_reset_plan() (patched in place, 0361 pattern) with the reset grants.

CREATE TABLE public.import_held_uploads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       uuid NOT NULL REFERENCES public.master_reconciliation_runs (id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES public.users (id),
  state        text NOT NULL DEFAULT 'held' CHECK (state IN ('held', 'accepted', 'rejected', 'withdrawn')),
  note         text,
  decided_by   uuid REFERENCES public.users (id),
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX import_held_uploads_state_idx ON public.import_held_uploads (state) WHERE state = 'held';
ALTER TABLE public.import_held_uploads OWNER TO pmis_definer;

-- Row security: enabled and forced. The definer-only policy (0930/1119 pattern) makes the import_held_* doors below the
-- only way in and out; pmis_reset_owner is BYPASSRLS, so the data reset path is unaffected.
ALTER TABLE public.import_held_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_held_uploads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON public.import_held_uploads;
CREATE POLICY rls_definer ON public.import_held_uploads FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

-- Who may decide a held upload: the same right that applies a Master import (the Master import module, apply action).
CREATE OR REPLACE FUNCTION public.import_held_can_decide() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.mi_can_use()
$$;

CREATE OR REPLACE FUNCTION public.import_held_uploads_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); decide boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  decide := public.import_held_can_decide();
  RETURN jsonb_build_object(
    'can_decide', decide,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', h.id, 'run_id', h.run_id, 'file_name', r.file_name, 'state', h.state, 'note', h.note,
        'requested_by', h.requested_by, 'decided_by', h.decided_by, 'decided_at', h.decided_at, 'created_at', h.created_at,
        'can_decide_row', decide, 'can_withdraw', (h.requested_by = me AND h.state = 'held'))
        ORDER BY h.created_at DESC)
      FROM public.import_held_uploads h JOIN public.master_reconciliation_runs r ON r.id = h.run_id
      WHERE (decide AND h.state = 'held') OR h.requested_by = me), '[]'::jsonb));
END $$;

-- Accept or reject a held upload (deciders only). accept only marks the decision: the API then applies the run under accept_incomplete rules.
CREATE OR REPLACE FUNCTION public.import_held_decide(p_id uuid, p_action text, p_reason text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h public.import_held_uploads%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.import_held_can_decide() THEN RAISE EXCEPTION 'only an authorized uploader decides a held upload' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_action IS NULL OR p_action NOT IN ('accept', 'reject') THEN
    RAISE EXCEPTION 'action is accept or reject' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO h FROM public.import_held_uploads WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'held upload not found' USING ERRCODE = 'no_data_found'; END IF;
  IF h.state <> 'held' THEN RAISE EXCEPTION 'held upload already %', h.state USING ERRCODE = 'raise_exception'; END IF;
  UPDATE public.import_held_uploads
     SET state = CASE p_action WHEN 'accept' THEN 'accepted' ELSE 'rejected' END,
         decided_by = public.app_actor(), decided_at = now(), note = nullif(trim(p_note), '')
   WHERE id = p_id;
  PERFORM public.log_audit_write(p_action, 'import_held_upload', p_id::text, jsonb_build_object('run_id', h.run_id, 'requested_by', h.requested_by), jsonb_build_object('state', CASE p_action WHEN 'accept' THEN 'accepted' ELSE 'rejected' END, 'note', p_note), p_reason);
  RETURN jsonb_build_object('id', p_id, 'state', CASE p_action WHEN 'accept' THEN 'accepted' ELSE 'rejected' END, 'run_id', h.run_id);
END $$;

-- The requester withdraws their own held upload (held only).
CREATE OR REPLACE FUNCTION public.import_held_withdraw(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h public.import_held_uploads%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO h FROM public.import_held_uploads WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'held upload not found' USING ERRCODE = 'no_data_found'; END IF;
  IF h.requested_by <> public.app_actor() THEN RAISE EXCEPTION 'only the requester withdraws a held upload' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF h.state <> 'held' THEN RAISE EXCEPTION 'held upload already %', h.state USING ERRCODE = 'raise_exception'; END IF;
  UPDATE public.import_held_uploads SET state = 'withdrawn', decided_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('withdraw', 'import_held_upload', p_id::text, jsonb_build_object('run_id', h.run_id), jsonb_build_object('state', 'withdrawn'), p_reason);
  RETURN jsonb_build_object('id', p_id, 'state', 'withdrawn');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['import_held_can_decide()', 'import_held_uploads_json()', 'import_held_decide(uuid,text,text,text)', 'import_held_withdraw(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.import_held_uploads_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.import_held_decide(uuid, text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.import_held_withdraw(uuid, text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): a held upload is transient staging, cleared on a project data reset.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''import_held_uploads''' IN def) = 0 THEN
    IF position('''master_reconciliation_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: master_reconciliation_runs anchor was not found'; END IF;
    def := replace(def, '''master_reconciliation_runs''', '''import_held_uploads'', ''master_reconciliation_runs''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, DELETE ON public.import_held_uploads TO pmis_reset_owner;
