-- Q-02: per-photo QC review inside task photo slots.
-- Additive only: four columns on document_files (pending|accepted|rejected, reason, reviewer, time), a guard that keeps an accepted photo
-- from being superseded or withdrawn, and three functions. A rejected photo is never deleted: it stays a version with its reason.
-- The switch is photo_rules.review_required of the placement (document type); default OFF, so nothing changes until it is turned on.

ALTER TABLE document_files ADD COLUMN IF NOT EXISTS qc_status text NOT NULL DEFAULT 'pending';
ALTER TABLE document_files ADD COLUMN IF NOT EXISTS qc_reason text;
ALTER TABLE document_files ADD COLUMN IF NOT EXISTS qc_by uuid;
ALTER TABLE document_files ADD COLUMN IF NOT EXISTS qc_at timestamptz;
DO $$ BEGIN
  ALTER TABLE document_files ADD CONSTRAINT document_files_qc_status_check CHECK (qc_status IN ('pending', 'accepted', 'rejected'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS document_files_qc_idx ON document_files (slot_id) WHERE is_current AND withdrawn_at IS NULL;

CREATE OR REPLACE FUNCTION doc_files_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a stored document file is never deleted (withdraw or supersede it)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - 'is_current' - 'superseded_by' - 'withdrawn_at' - 'withdrawn_by' - 'approved_date' - 'stored_name' - 'qc_status' - 'qc_reason' - 'qc_by' - 'qc_at')
     IS DISTINCT FROM (to_jsonb(OLD) - 'is_current' - 'superseded_by' - 'withdrawn_at' - 'withdrawn_by' - 'approved_date' - 'stored_name' - 'qc_status' - 'qc_reason' - 'qc_by' - 'qc_at') THEN
    RAISE EXCEPTION 'the content columns of a stored document file never change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.qc_status = 'accepted' AND ((OLD.is_current AND NOT NEW.is_current) OR (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'an accepted photo is locked (it cannot be replaced or withdrawn)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.qc_status IS DISTINCT FROM OLD.qc_status AND OLD.qc_status <> 'pending' THEN
    RAISE EXCEPTION 'a photo decision is final (upload a new photo into the slot)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

-- Is the QC switch on for this slot? The published version the slot was built from wins; else the live placement.
CREATE OR REPLACE FUNCTION doc_photo_review_required(p_slot uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT dt.kind::text = 'photo' AND coalesce(lower(coalesce(v.spec -> 'photo_rules', dt.photo_rules) ->> 'review_required') = 'true', false)
  FROM public.document_slots ds JOIN public.document_types dt ON dt.id = ds.doc_type_id
  LEFT JOIN public.document_type_versions v ON v.id = ds.doc_type_version_id
  WHERE ds.id = p_slot);
END $$;

-- Photo slots of a task that still hold current photos without an accepted decision (the approve gate counts them).
CREATE OR REPLACE FUNCTION doc_photo_qc_open(p_task uuid) RETURNS int
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT count(DISTINCT ds.id)::int FROM public.document_slots ds JOIN public.document_files f ON f.slot_id = ds.id
  WHERE ds.task_id = p_task AND ds.status::text <> 'not_required' AND f.is_current AND f.withdrawn_at IS NULL AND f.qc_status <> 'accepted'
    AND public.doc_photo_review_required(ds.id));
END $$;

-- The reviewer decides the photos of one slot. p_decisions = [{file_id, decision: accept|reject, reason}]. A rejection needs a reason.
-- Any rejection returns the task to entry through wf_reject (the reviewer's own rights are checked there) with this slot rejected, so only it reopens
-- for upload; every rejected photo's uploader gets a photo_rejected notification linking to the slot. An accept-only call keeps the slot in review.
CREATE OR REPLACE FUNCTION doc_photo_decide(p_slot uuid, p_version int, p_decisions jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); s public.document_slots%ROWTYPE; t public.task_instances%ROWTYPE; d jsonb; f public.document_files%ROWTYPE;
  dec text; why text; acc int := 0; rej int := 0; reasons text := ''; n int; lvl_kind text; u record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = p_slot;
  IF NOT FOUND OR s.task_id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  t := public.wf_lock_task(s.task_id, p_version);
  IF s.status::text <> 'in_review' OR t.state NOT IN ('in_review', 'in_approval') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Photos are decided while the slot is in review.'));
  END IF;
  IF NOT public.doc_photo_review_required(p_slot) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Photo review is not switched on for this placement.'));
  END IF;
  IF p_decisions IS NULL OR jsonb_typeof(p_decisions) <> 'array' OR jsonb_array_length(p_decisions) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'No decisions given.'));
  END IF;
  n := public.wf_task_levels(s.task_id);
  lvl_kind := public.wf_kind(n, t.current_level);
  PERFORM public.wf_require_grant(t.region_id, CASE lvl_kind WHEN 'approve' THEN 'approve' ELSE 'view' END::public."PermissionAction");
  PERFORM public.wf_require_actor(s.task_id, lvl_kind, actor);
  FOR d IN SELECT * FROM jsonb_array_elements(p_decisions) LOOP
    dec := d ->> 'decision'; why := nullif(btrim(coalesce(d ->> 'reason', '')), '');
    IF dec NOT IN ('accept', 'reject') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Decision must be accept or reject.')); END IF;
    IF dec = 'reject' AND why IS NULL THEN PERFORM public.wf_err('note_required'); END IF;
    SELECT * INTO f FROM public.document_files WHERE id = (d ->> 'file_id')::uuid AND slot_id = p_slot AND is_current AND withdrawn_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A photo does not belong to this slot.')); END IF;
    IF f.qc_status <> 'pending' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A photo already has a decision.')); END IF;
    -- a rejected photo leaves the current set but is never deleted or withdrawn: it stays as a version with its reason, reviewer and time
    UPDATE public.document_files SET qc_status = CASE dec WHEN 'accept' THEN 'accepted' ELSE 'rejected' END, qc_reason = why, qc_by = actor, qc_at = now(),
      is_current = CASE dec WHEN 'accept' THEN is_current ELSE false END WHERE id = f.id;
    IF dec = 'accept' THEN acc := acc + 1; ELSE
      rej := rej + 1; reasons := reasons || CASE WHEN reasons = '' THEN '' ELSE '; ' END || why;
      INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
      VALUES (f.uploaded_by, 'in_app', 'photo_rejected', 'A photo was rejected', public.wf_label(s.task_id) || ': ' || why, s.task_id, '/tasks/' || s.task_id::text || '?slot=' || p_slot::text);
    END IF;
  END LOOP;
  PERFORM public.wf_audit('photo_qc', s.task_id, NULL, jsonb_build_object('slot_id', p_slot, 'accepted', acc, 'rejected', rej), nullif(reasons, ''));
  IF rej > 0 THEN
    PERFORM public.wf_reject(s.task_id, t.version, reasons, jsonb_build_array(jsonb_build_object('slot_id', p_slot, 'reason', reasons)));
  END IF;
  RETURN jsonb_build_object('accepted', acc, 'rejected', rej, 'returned', rej > 0);
END $$;

-- The governed notification types, additively: the catalogue as it stands (whatever other migrations did to it) is kept as notif_catalogue_core() and
-- notif_catalogue() returns it plus the rows listed here (photo_rejected; the uploader of a rejected photo, in-app on, email off). A row whose code the core
-- already has is not added twice. Re-running this file changes nothing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notif_catalogue_core' AND pronamespace = 'public'::regnamespace) THEN
    ALTER FUNCTION notif_catalogue() RENAME TO notif_catalogue_core;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION notif_catalogue_extra_2600() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_array(jsonb_build_object(
    'code', 'photo_rejected', 'category', 'tasks', 'label_en', 'Photo rejected', 'label_ar', 'صورة مرفوضة', 'kind', 'photo_rejected',
    'default_recipients', jsonb_build_array('affected_user'), 'eligible_roles', '"all"'::jsonb, 'system_admins_only', false, 'mandatory', false, 'immediate', false,
    'default_channels', jsonb_build_object('in_app', true, 'email', false)))
$$;
CREATE OR REPLACE FUNCTION notif_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(public.notif_catalogue_core(), '[]'::jsonb) || coalesce((
    SELECT jsonb_agg(x) FROM jsonb_array_elements(public.notif_catalogue_extra_2600()) x
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.notif_catalogue_core()) c WHERE c ->> 'code' = x ->> 'code')), '[]'::jsonb)
$$;

-- The DB door of the photo gate: a task cannot move forward (review to the next level, or final approval) while a review-required photo slot holds a current
-- photo without an accepted decision. wf_complete and every caller (bulk, act-on-behalf) go through this trigger. With the switch off, doc_photo_qc_open is 0.
CREATE OR REPLACE FUNCTION doc_photo_gate_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.state::text IN ('in_review', 'in_approval') AND (NEW.state::text = 'approved' OR NEW.current_level > OLD.current_level) AND public.doc_photo_qc_open(NEW.id) > 0 THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Photo slots still wait for a decision on each photo.'));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS task_instances_photo_gate ON task_instances;
CREATE TRIGGER task_instances_photo_gate BEFORE UPDATE OF state, current_level ON task_instances FOR EACH ROW EXECUTE FUNCTION doc_photo_gate_guard();

-- The photo QC queue of the caller: slots in review whose current level the caller holds (or a System Admin), inside the caller's regions.
CREATE OR REPLACE FUNCTION doc_photo_queue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; out jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('sites', 'view');
  SELECT coalesce(jsonb_agg(to_jsonb(q) - 'upd' ORDER BY q.upd, q.slot_id), '[]'::jsonb) INTO out FROM (
    SELECT ds.id::text AS slot_id, t.id::text AS task_id, t.task_code, s.site_code, dt.name_en, dt.name_ar, ds.candidate_label, t.version, t.updated_at AS upd,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'original_name', f.original_name, 'mime_type', f.mime_type, 'qc_status', f.qc_status, 'uploaded_at', f.uploaded_at, 'uploaded_by', f.uploaded_by) ORDER BY f.uploaded_at), '[]'::jsonb)
         FROM public.document_files f WHERE f.slot_id = ds.id AND f.is_current AND f.withdrawn_at IS NULL) AS files
    FROM public.document_slots ds JOIN public.task_instances t ON t.id = ds.task_id JOIN public.sites s ON s.id = t.site_id AND s.region_id = t.region_id
    JOIN public.document_types dt ON dt.id = ds.doc_type_id
    WHERE ds.status::text = 'in_review' AND t.state::text IN ('in_review', 'in_approval') AND public.doc_photo_review_required(ds.id)
      AND (regs IS NULL OR t.region_id = ANY (regs))
      AND (public.app_user_is_system_admin(actor) OR public.wf_is_eligible(t.id, public.wf_kind(public.wf_task_levels(t.id), t.current_level), actor))
    ORDER BY t.updated_at, ds.id LIMIT 200) q;
  RETURN out;
END $$;

DO $$
BEGIN
  ALTER FUNCTION doc_photo_review_required(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION doc_photo_qc_open(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION doc_photo_decide(uuid, int, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION doc_photo_queue() OWNER TO pmis_definer;
  ALTER FUNCTION doc_photo_gate_guard() OWNER TO pmis_definer;
  ALTER FUNCTION notif_catalogue() OWNER TO pmis_definer;
  ALTER FUNCTION notif_catalogue_extra_2600() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION doc_photo_queue(), doc_photo_gate_guard(), notif_catalogue(), notif_catalogue_extra_2600() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION doc_photo_queue(), doc_photo_gate_guard(), notif_catalogue(), notif_catalogue_extra_2600() TO pmis_definer;
  REVOKE ALL ON FUNCTION doc_photo_review_required(uuid), doc_photo_qc_open(uuid), doc_photo_decide(uuid, int, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION doc_photo_review_required(uuid), doc_photo_qc_open(uuid), doc_photo_decide(uuid, int, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION doc_photo_review_required(uuid), doc_photo_qc_open(uuid), doc_photo_decide(uuid, int, jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION doc_photo_queue() TO pmis_app;
  END IF;
END $$;

-- The mail kind 'photo_rejected' (written above) joins mail_kind_catalogue() so it can be switched on or off in Settings > Mail like every other kind. Same in-place patch as 1070
-- (idempotent, anchor checked: raises when the end of the kind list is not found). Only mail_kind_catalogue() is touched. SAFE TO REPEAT.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''photo_rejected''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''photo_rejected''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;
