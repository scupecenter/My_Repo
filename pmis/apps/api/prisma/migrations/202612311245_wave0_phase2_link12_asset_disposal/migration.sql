-- Wave 0 LINK-12: approving the dismantle record opened for one asset
-- retired every asset on the site. asset_disposal_decide_json writes
-- data.asset_id into the dismantle record, but the asset_register_event
-- dismantle branch updated by site_id alone; the proposer could also
-- approve their own request, a linked steering submission was never
-- waited for, the dismantle record of a site was reused for a
-- different asset without refreshing data.asset_id, and PM plans
-- stayed active until close.
--
-- This migration, without copying any existing function body:
--   1. adds an original asset_dismantle_apply door that retires only
--      the explicitly selected assets: one data.asset_id, or an
--      explicit data.asset_ids list together with an explicit
--      data.asset_ids_confirmed confirmation. No selection, an
--      unconfirmed list, a malformed or unknown id, an asset of
--      another site, or an ambiguous asset_id/asset_ids pair is
--      refused with a structured error and the approval rolls back;
--      a site-wide update is never performed. PM plans of exactly
--      the retired assets are cancelled in the same transaction
--      (idempotent: only active plans move).
--   2. rewrites the dismantle branch of asset_register_event in
--      place from its live definition (pg_get_functiondef) with one
--      strict anchor replacement, failing closed on drift.
--   3. narrows the dismantle-record reuse inside
--      asset_disposal_decide_json to a record already naming the
--      same asset (same strict-anchor transform), renames that door
--      to an inner door with no app execute, and installs an original
--      wrapper under the public name that refuses approval by the
--      proposer (System Admin included), requires an active approved
--      steering decision when a submission is linked, delegates to
--      the inner door, and cancels the asset's active PM plans on
--      approve as well as on close.
CREATE OR REPLACE FUNCTION public.asset_dismantle_apply(p_record_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $link12$
DECLARE
  rec public.register_records%ROWTYPE;
  single_id text;
  listed jsonb;
  confirmed boolean;
  ids uuid[] := ARRAY[]::uuid[];
  one text;
  uid uuid;
  asset_row public.asset_lifecycle%ROWTYPE;
  retired integer := 0;
BEGIN
  SELECT * INTO rec FROM public.register_records WHERE id = p_record_id;
  IF NOT FOUND OR rec.register_key <> 'dismantle' THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'dismantle record not found',
      DETAIL = jsonb_build_object('code', 'dismantle_record_not_found',
        'record_id', p_record_id, 'can_execute', false)::text;
  END IF;

  single_id := nullif(btrim(coalesce(rec.data ->> 'asset_id', '')), '');
  listed := rec.data -> 'asset_ids';
  confirmed := coalesce(rec.data -> 'asset_ids_confirmed', 'false'::jsonb) = 'true'::jsonb
               OR lower(coalesce(rec.data ->> 'asset_ids_confirmed', '')) = 'true';

  IF listed IS NOT NULL AND jsonb_typeof(listed) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'data.asset_ids must be a list of asset ids',
      DETAIL = jsonb_build_object('code', 'dismantle_asset_selection_invalid',
        'record_id', rec.id, 'can_execute', false)::text;
  END IF;

  IF single_id IS NOT NULL AND listed IS NOT NULL AND jsonb_array_length(listed) > 0 THEN
    IF NOT (jsonb_array_length(listed) = 1 AND listed ->> 0 = single_id) THEN
      RAISE EXCEPTION USING ERRCODE = '22023',
        MESSAGE = 'ambiguous dismantle asset selection: data.asset_id and data.asset_ids disagree',
        DETAIL = jsonb_build_object('code', 'dismantle_asset_selection_ambiguous',
          'record_id', rec.id, 'can_execute', false)::text;
    END IF;
    listed := NULL;
  END IF;

  IF single_id IS NOT NULL THEN
    IF single_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION USING ERRCODE = '22023',
        MESSAGE = 'data.asset_id is not an asset id',
        DETAIL = jsonb_build_object('code', 'dismantle_asset_selection_invalid',
          'record_id', rec.id, 'value', single_id, 'can_execute', false)::text;
    END IF;
    ids := ARRAY[single_id::uuid];
  ELSIF listed IS NOT NULL AND jsonb_array_length(listed) > 0 THEN
    IF NOT confirmed THEN
      RAISE EXCEPTION USING ERRCODE = '22023',
        MESSAGE = 'confirm the dismantle asset list explicitly (data.asset_ids_confirmed) before approval',
        DETAIL = jsonb_build_object('code', 'dismantle_asset_selection_unconfirmed',
          'record_id', rec.id,
          'asset_ids', listed, 'can_execute', false)::text;
    END IF;
    FOR one IN SELECT e FROM jsonb_array_elements_text(listed) e LOOP
      IF one !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION USING ERRCODE = '22023',
          MESSAGE = 'data.asset_ids contains a value that is not an asset id',
          DETAIL = jsonb_build_object('code', 'dismantle_asset_selection_invalid',
            'record_id', rec.id, 'value', one, 'can_execute', false)::text;
      END IF;
      IF NOT (one::uuid = ANY (ids)) THEN
        ids := ids || one::uuid;
      END IF;
    END LOOP;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'select the asset to dismantle (data.asset_id, or a confirmed data.asset_ids list) before approval',
      DETAIL = jsonb_build_object('code', 'dismantle_asset_selection_required',
        'record_id', rec.id, 'site_id', rec.site_id, 'can_execute', false)::text;
  END IF;

  FOREACH uid IN ARRAY ids LOOP
    SELECT * INTO asset_row FROM public.asset_lifecycle
     WHERE id = uid AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '22023',
        MESSAGE = 'selected dismantle asset does not exist',
        DETAIL = jsonb_build_object('code', 'dismantle_asset_not_found',
          'record_id', rec.id, 'asset_id', uid, 'can_execute', false)::text;
    END IF;
    IF rec.site_id IS NOT NULL AND asset_row.site_id IS NOT NULL
       AND asset_row.site_id <> rec.site_id THEN
      RAISE EXCEPTION USING ERRCODE = '22023',
        MESSAGE = 'selected dismantle asset belongs to another site',
        DETAIL = jsonb_build_object('code', 'dismantle_asset_wrong_site',
          'record_id', rec.id, 'asset_id', uid,
          'asset_site_id', asset_row.site_id, 'record_site_id', rec.site_id,
          'can_execute', false)::text;
    END IF;
    IF asset_row.status IN ('retired', 'disposed') THEN
      CONTINUE;
    END IF;
    UPDATE public.asset_lifecycle
       SET status = 'retired',
           retired_at = coalesce(retired_at, current_date),
           site_id = NULL, site_ref = NULL, project_id = NULL,
           version = version + 1, updated_at = now()
     WHERE id = asset_row.id;
    UPDATE public.om_pm_plans
       SET status = 'cancelled', next_due_at = NULL,
           version = version + 1, updated_at = now()
     WHERE asset_id = asset_row.id AND removed_at IS NULL AND status = 'active';
    PERFORM public.asset_event_write(asset_row.id, 'disposal', asset_row.status, 'retired',
      jsonb_build_object('source', 'dismantle_record', 'record_id', rec.id,
        'selection', CASE WHEN single_id IS NOT NULL THEN 'asset_id' ELSE 'asset_ids' END),
      'Wave 0 LINK-12 dismantle approval');
    retired := retired + 1;
  END LOOP;
  RETURN retired;
END
$link12$;

DO $link12_event$
DECLARE
  def text;
  anchor text := E'  ELSIF NEW.register_key = ''dismantle'' AND NEW.site_id IS NOT NULL THEN\n    UPDATE public.asset_lifecycle SET status = ''retired'',\n      retired_at = coalesce(retired_at, current_date),\n      site_id = NULL, site_ref = NULL, project_id = NULL,\n      version = version + 1, updated_at = now()\n     WHERE site_id = NEW.site_id AND removed_at IS NULL\n       AND status NOT IN (''retired'',''disposed'');';
  replacement text := E'  ELSIF NEW.register_key = ''dismantle'' THEN\n    PERFORM public.asset_dismantle_apply(NEW.id);';
  hits integer;
BEGIN
  IF to_regprocedure('public.asset_register_event()') IS NULL THEN
    RAISE EXCEPTION 'LINK-12: asset_register_event() does not exist; refusing to guess its dismantle branch'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  def := pg_get_functiondef('public.asset_register_event()'::regprocedure);
  IF position(replacement IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN
      RAISE EXCEPTION 'LINK-12: dismantle branch anchor found % times, expected exactly 1', hits
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    EXECUTE replace(def, anchor, replacement);
    def := pg_get_functiondef('public.asset_register_event()'::regprocedure);
    IF position(replacement IN def) = 0 THEN
      RAISE EXCEPTION 'LINK-12: dismantle branch was not scoped as expected'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
  END IF;
END
$link12_event$;

DO $link12_decide$
DECLARE
  def text;
  anchor text := E'       WHERE r.register_key = ''dismantle'' AND r.site_id = a.site_id\n         AND r.record_type = ''te'' AND r.version_no = 1 AND r.state <> ''voided'' LIMIT 1;';
  replacement text := E'       WHERE r.register_key = ''dismantle'' AND r.site_id = a.site_id\n         AND r.data ->> ''asset_id'' = a.id::text\n         AND r.record_type = ''te'' AND r.version_no = 1 AND r.state <> ''voided'' LIMIT 1;';
  hits integer;
BEGIN
  IF to_regprocedure('public.asset_disposal_decide_json_wave0_inner(uuid,text,jsonb,text)') IS NOT NULL THEN
    RETURN;
  END IF;
  IF to_regprocedure('public.asset_disposal_decide_json(uuid,text,jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'LINK-12: asset_disposal_decide_json(uuid,text,jsonb,text) does not exist'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  def := pg_get_functiondef('public.asset_disposal_decide_json(uuid,text,jsonb,text)'::regprocedure);
  IF position(replacement IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN
      RAISE EXCEPTION 'LINK-12: dismantle reuse anchor found % times, expected exactly 1', hits
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    EXECUTE replace(def, anchor, replacement);
  END IF;
  ALTER FUNCTION public.asset_disposal_decide_json(uuid, text, jsonb, text)
    RENAME TO asset_disposal_decide_json_wave0_inner;
END
$link12_decide$;

CREATE OR REPLACE FUNCTION public.asset_disposal_decide_json(
  p_id uuid, p_action text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $link12_wrapper$
DECLARE
  actor uuid := public.app_actor();
  d public.asset_disposal_requests%ROWTYPE;
  result jsonb;
BEGIN
  SELECT * INTO d FROM public.asset_disposal_requests
   WHERE id = p_id AND removed_at IS NULL;
  IF FOUND AND p_action = 'approve' THEN
    IF actor IS NOT NULL AND d.proposed_by IS NOT NULL AND d.proposed_by = actor THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/approved_by', 'proposer_cannot_approve',
          'The proposer cannot approve their own disposal request.')));
    END IF;
    IF d.steering_submission_id IS NOT NULL
       AND to_regclass('public.steering_decisions') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.steering_decisions sd
                        WHERE sd.submission_id = d.steering_submission_id
                          AND sd.outcome IN ('approved', 'approved_with_conditions')
                          AND sd.status = 'active') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/steering_submission_id', 'steering_approval_required',
          'The linked steering submission has no active approved decision yet.')));
    END IF;
  END IF;

  result := public.asset_disposal_decide_json_wave0_inner(p_id, p_action, p_body, p_reason);

  IF p_action IN ('approve', 'close') AND d.asset_id IS NOT NULL THEN
    UPDATE public.om_pm_plans
       SET status = 'cancelled', next_due_at = NULL,
           version = version + 1, updated_at = now()
     WHERE asset_id = d.asset_id AND removed_at IS NULL AND status = 'active';
  END IF;
  RETURN result;
END
$link12_wrapper$;

DO $link12_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.asset_dismantle_apply(uuid) OWNER TO sham_definer;
    ALTER FUNCTION public.asset_disposal_decide_json(uuid, text, jsonb, text) OWNER TO sham_definer;
    IF to_regprocedure('public.asset_disposal_decide_json_wave0_inner(uuid,text,jsonb,text)') IS NOT NULL THEN
      ALTER FUNCTION public.asset_disposal_decide_json_wave0_inner(uuid, text, jsonb, text) OWNER TO sham_definer;
    END IF;
    IF to_regclass('public.steering_decisions') IS NOT NULL THEN
      GRANT SELECT ON public.steering_decisions TO sham_definer;
    END IF;
    GRANT SELECT, UPDATE ON public.om_pm_plans TO sham_definer;
  END IF;
  REVOKE ALL ON FUNCTION public.asset_dismantle_apply(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.asset_disposal_decide_json(uuid, text, jsonb, text) FROM PUBLIC;
  IF to_regprocedure('public.asset_disposal_decide_json_wave0_inner(uuid,text,jsonb,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.asset_disposal_decide_json_wave0_inner(uuid, text, jsonb, text) FROM PUBLIC;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      REVOKE ALL ON FUNCTION public.asset_disposal_decide_json_wave0_inner(uuid, text, jsonb, text) FROM sham_app;
      REVOKE ALL ON FUNCTION public.asset_dismantle_apply(uuid) FROM sham_app;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.asset_disposal_decide_json(uuid, text, jsonb, text) TO sham_app;
  END IF;
END
$link12_grants$;
