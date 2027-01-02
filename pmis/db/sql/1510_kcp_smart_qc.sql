-- 1510: KCP and Smart QC control points (ISDP-05), on the visit-checklist
-- field forms (1507) and the existing Quality register (qc/itp/snag/ncr).
-- Mirror: apps/api/prisma/migrations/1510_kcp_smart_qc/migration.sql (byte-identical).
--
-- WHAT. A `check` field of a field-form template may carry a `qc` setting
-- {kind: kcp|smart_qc, severity, on_fail: none|snag|ncr|snag_ncr, blocking,
-- optional, measurement {unit, min, max, required}, comment_required_on_fail,
-- snag_type_code, snag_scope: CW|TE, ncr_stage, ncr_target_days};
-- the form may carry `quality` settings (independent approver, required
-- task/work-order/acceptance links, decision SLA, sampling rate, acceptance
-- limits, AI draft, notifications). A required control point is answered
-- pass/fail and always needs its photo, pass or fail; an optional point may
-- be skipped, and a sampled-out point is recorded skipped. Sampling only
-- ever leaves out an UNANSWERED point: an answered point is always
-- inspected (and a failure always creates its follow-up), whatever the
-- sample rate. The sample bucket is one hash in the rules and here:
-- h = h*31 + char, bucket = h mod 100, over '<client_id>:<field_key>'. The template
-- version and the point/quality snapshots are pinned on every row, so a
-- later template edit never changes a submitted point retroactively. On
-- submit one field_form_qc_points row per point is written and a failed
-- point CREATES its Snag (snags, of the configured active type and stream,
-- raised by the System actor of 1368 with the executor as finder) and/or
-- its NCR record (register_records, register quality, record_type ncr, of
-- the configured stage and target date) in the same transaction, linked
-- from the point (snag_id / ncr_record_id, each unique); a replay of the
-- submission (client_id) creates nothing twice, and a follow-up that
-- cannot be created (type gone or inactive, severity inactive, Quality
-- register unavailable) refuses the submission instead of being dropped
-- silently. The central notification engine (notify_emit) tells the admins
-- and the Quality entry holders; the snag entry level is told through
-- qc_notify_level as for a hand-raised snag. Approval is per point through
-- field_form_qc_decide: Quality approve right in the region, approver
-- different from the executor, a failed point is never approved, a
-- rejection needs a note, and an existing Snag / Quality NCR record may be
-- linked only where the point has none yet, and only of the same site; an
-- auto-created link is never replaced. The dashboard quality card reads
-- field_form_qc_dashboard() (live aggregate, quality view). No parallel
-- register or engine. Additive: forms
-- without a qc point behave exactly as before. New table: RLS on, KEEP in
-- data_reset_plan(), dual revoke in app_grants.sql.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS field_form_qc_points (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id        uuid NOT NULL REFERENCES field_form_submissions (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  site_id              uuid NOT NULL,
  region_id            integer NOT NULL,
  field_key            text NOT NULL CHECK (field_key ~ '^[a-z0-9_]{2,30}$'),
  kind                 text NOT NULL CHECK (kind IN ('kcp', 'smart_qc')),
  severity             text NOT NULL CHECK (severity IN ('critical', 'major', 'minor')),
  blocking             boolean NOT NULL DEFAULT false,
  result               text NOT NULL CHECK (result IN ('pass', 'fail', 'skipped')),
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'rework', 'skipped')),
  measurement          numeric,
  measurement_unit     text CHECK (measurement_unit IS NULL OR char_length(btrim(measurement_unit)) BETWEEN 1 AND 20),
  comment              text CHECK (comment IS NULL OR char_length(comment) <= 1000),
  sampled              boolean NOT NULL DEFAULT true,
  template_version     integer,
  point_snapshot       jsonb NOT NULL DEFAULT '{}'::jsonb,
  quality_snapshot     jsonb NOT NULL DEFAULT '{}'::jsonb,
  rework_of_submission_id uuid REFERENCES field_form_submissions (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  followup_action      text NOT NULL DEFAULT 'none' CHECK (followup_action IN ('none', 'snag', 'ncr', 'snag_ncr')),
  executor_id          uuid NOT NULL,
  task_id              uuid,
  work_order_ref       text CHECK (work_order_ref IS NULL OR char_length(btrim(work_order_ref)) BETWEEN 1 AND 80),
  acceptance_record_id uuid,
  snag_id              uuid,
  ncr_record_id        uuid,
  decided_by           uuid,
  decided_at           timestamptz(6),
  decision_note        text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  created_at           timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (submission_id, field_key)
);
COMMENT ON TABLE field_form_qc_points IS 'KCP/Smart QC control points (ISDP-05, migration 1510): one row per control point of a filled field form, photo in field_form_photos. Door table: written by field_form_submit(), decided by field_form_qc_decide().';
CREATE INDEX IF NOT EXISTS field_form_qc_points_site_idx ON field_form_qc_points (site_id, status, created_at DESC);
-- One created Snag / NCR record belongs to one control point, ever.
CREATE UNIQUE INDEX IF NOT EXISTS field_form_qc_points_snag_uidx ON field_form_qc_points (snag_id) WHERE snag_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS field_form_qc_points_ncr_uidx ON field_form_qc_points (ncr_record_id) WHERE ncr_record_id IS NOT NULL;
ALTER TABLE field_form_qc_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_form_qc_points FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'field_form_qc_points' AND policyname = 'field_form_qc_points_door') THEN
    CREATE POLICY field_form_qc_points_door ON field_form_qc_points FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- A decided point is history: status moves pending -> approved|rejected|rework once.
CREATE OR REPLACE FUNCTION field_form_qc_point_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'pending' AND (NEW.status <> OLD.status OR NEW.decided_by IS DISTINCT FROM OLD.decided_by) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A decided control point is not decided again.'));
  END IF;
  IF (OLD.snag_id IS NOT NULL AND NEW.snag_id IS DISTINCT FROM OLD.snag_id)
     OR (OLD.ncr_record_id IS NOT NULL AND NEW.ncr_record_id IS DISTINCT FROM OLD.ncr_record_id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The Snag/NCR record a control point created is its history and is not replaced.'));
  END IF;
  IF NEW.status = 'approved' AND NEW.result = 'fail' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A failed control point is never approved.'));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_field_form_qc_point_guard ON field_form_qc_points;
CREATE TRIGGER z_field_form_qc_point_guard BEFORE UPDATE ON field_form_qc_points
  FOR EACH ROW EXECUTE FUNCTION field_form_qc_point_guard();

CREATE OR REPLACE FUNCTION admin_set_field_forms(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; f jsonb; fl jsonb; codes text[] := '{}'; keys text[]; n int := 0; has_qc boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR (CASE WHEN jsonb_typeof(p_body) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x <> 'forms') ELSE false END)
     OR coalesce(jsonb_typeof(p_body -> 'forms'), 'missing') <> 'array'
     OR (CASE WHEN jsonb_typeof(p_body -> 'forms') = 'array' THEN jsonb_array_length(p_body -> 'forms') > 20 ELSE false END) THEN
    PERFORM public.wfe_err1('/forms', 'invalid', 'Forms are a list of at most 20.');
  END IF;
  FOR f IN SELECT value FROM jsonb_array_elements(p_body -> 'forms') LOOP
    IF jsonb_typeof(f) <> 'object'
       OR (CASE WHEN jsonb_typeof(f) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('code', 'name_en', 'name_ar', 'enabled', 'signature', 'fields', 'quality')) ELSE false END)
       OR coalesce(jsonb_typeof(f -> 'code'), 'missing') <> 'string' OR coalesce(f ->> 'code', '') !~ '^[a-z0-9_]{2,30}$'
       OR coalesce(jsonb_typeof(f -> 'name_en'), 'missing') <> 'string' OR coalesce(char_length(btrim(f ->> 'name_en')), 0) NOT BETWEEN 1 AND 80
       OR coalesce(jsonb_typeof(f -> 'name_ar'), 'missing') <> 'string' OR coalesce(char_length(btrim(f ->> 'name_ar')), 81) > 80
       OR coalesce(jsonb_typeof(f -> 'enabled'), 'missing') <> 'boolean' OR coalesce(jsonb_typeof(f -> 'signature'), 'missing') <> 'boolean'
       OR coalesce(jsonb_typeof(f -> 'fields'), 'missing') <> 'array'
       OR (CASE WHEN jsonb_typeof(f -> 'fields') = 'array' THEN jsonb_array_length(f -> 'fields') > 30 ELSE false END) THEN
      PERFORM public.wfe_err1('/forms', 'invalid', 'Each form is {code (2 to 30 of a-z, 0-9, _), name_en (1 to 80), name_ar (up to 80), enabled, signature, fields (at most 30)}.');
    END IF;
    IF f ? 'quality' AND (jsonb_typeof(f -> 'quality') <> 'object'
       OR (CASE WHEN jsonb_typeof(f -> 'quality') = 'object' THEN
             EXISTS (SELECT 1 FROM jsonb_object_keys(f -> 'quality') x WHERE x NOT IN ('enabled', 'independent_approver', 'require_task', 'require_work_order', 'require_acceptance', 'decision_sla_days', 'sample_rate_pct', 'min_pass_rate_pct', 'max_critical_failed', 'ai_draft_enabled', 'notify_on_submit', 'notify_on_decision'))
             OR EXISTS (SELECT 1 FROM unnest(ARRAY['enabled', 'independent_approver', 'require_task', 'require_work_order', 'require_acceptance', 'ai_draft_enabled', 'notify_on_submit', 'notify_on_decision']) k
                        WHERE f -> 'quality' ? k AND jsonb_typeof(f -> 'quality' -> k) <> 'boolean')
             OR (f -> 'quality' ? 'decision_sla_days' AND (jsonb_typeof(f -> 'quality' -> 'decision_sla_days') <> 'number'
                   OR coalesce(f -> 'quality' ->> 'decision_sla_days', '') !~ '^([0-9]|[1-9][0-9]|[12][0-9][0-9]|3[0-5][0-9]|36[0-5])$'))
             OR EXISTS (SELECT 1 FROM unnest(ARRAY['sample_rate_pct', 'min_pass_rate_pct', 'max_critical_failed']) k
                        WHERE f -> 'quality' ? k AND (jsonb_typeof(f -> 'quality' -> k) <> 'number'
                              OR coalesce(f -> 'quality' ->> k, '') !~ '^([0-9]|[1-9][0-9]|100)$'))
           ELSE false END)) THEN
      PERFORM public.wfe_err1('/forms', 'invalid', 'quality is the KCP/Smart QC settings object of a form: boolean switches, decision_sla_days 0 to 365, sample/pass/critical limits 0 to 100.');
    END IF;
    IF (f ->> 'code') = ANY (codes) THEN PERFORM public.wfe_err1('/forms', 'invalid', 'A form code is used once.'); END IF;
    codes := codes || (f ->> 'code');
    keys := '{}'; has_qc := false;
    FOR fl IN SELECT value FROM jsonb_array_elements(f -> 'fields') LOOP
      IF jsonb_typeof(fl) <> 'object'
         OR (CASE WHEN jsonb_typeof(fl) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(fl) x WHERE x NOT IN ('key', 'label_en', 'label_ar', 'type', 'required', 'options', 'photo', 'qc')) ELSE false END)
         OR coalesce(jsonb_typeof(fl -> 'key'), 'missing') <> 'string' OR coalesce(fl ->> 'key', '') !~ '^[a-z0-9_]{2,30}$'
         OR coalesce(jsonb_typeof(fl -> 'label_en'), 'missing') <> 'string' OR coalesce(char_length(btrim(fl ->> 'label_en')), 0) NOT BETWEEN 1 AND 80
         OR coalesce(jsonb_typeof(fl -> 'label_ar'), 'missing') <> 'string' OR coalesce(char_length(btrim(fl ->> 'label_ar')), 81) > 80
         OR coalesce(jsonb_typeof(fl -> 'type'), 'missing') <> 'string' OR coalesce(fl ->> 'type', '') NOT IN ('text', 'longtext', 'number', 'yesno', 'choice', 'check')
         OR coalesce(jsonb_typeof(fl -> 'required'), 'missing') <> 'boolean'
         OR coalesce(jsonb_typeof(fl -> 'options'), 'missing') <> 'array'
         OR (fl ? 'photo' AND (jsonb_typeof(fl -> 'photo') <> 'string' OR coalesce(fl ->> 'photo', '') NOT IN ('none', 'optional', 'required') OR ((fl ->> 'photo') <> 'none' AND coalesce(fl ->> 'type', '') <> 'check')))
         OR (fl ? 'qc' AND (jsonb_typeof(fl -> 'qc') <> 'object'
              OR (CASE WHEN jsonb_typeof(fl -> 'qc') = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(fl -> 'qc') x WHERE x NOT IN ('kind', 'severity', 'on_fail', 'blocking', 'optional', 'measurement', 'comment_required_on_fail', 'snag_type_code', 'snag_scope', 'ncr_stage', 'ncr_target_days')) ELSE false END)
              OR coalesce(fl -> 'qc' ->> 'kind', '') NOT IN ('kcp', 'smart_qc')
              OR coalesce(fl -> 'qc' ->> 'severity', '') NOT IN ('critical', 'major', 'minor')
              OR coalesce(fl -> 'qc' ->> 'on_fail', '') NOT IN ('none', 'snag', 'ncr', 'snag_ncr')
              OR coalesce(jsonb_typeof(fl -> 'qc' -> 'blocking'), 'missing') <> 'boolean'
              OR (fl -> 'qc' ? 'optional' AND jsonb_typeof(fl -> 'qc' -> 'optional') <> 'boolean')
              OR (fl -> 'qc' ? 'comment_required_on_fail' AND jsonb_typeof(fl -> 'qc' -> 'comment_required_on_fail') <> 'boolean')
              OR (fl -> 'qc' ? 'measurement' AND fl -> 'qc' -> 'measurement' <> 'null'::jsonb AND (
                   jsonb_typeof(fl -> 'qc' -> 'measurement') <> 'object'
                   OR (CASE WHEN jsonb_typeof(fl -> 'qc' -> 'measurement') = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(fl -> 'qc' -> 'measurement') x WHERE x NOT IN ('unit', 'min', 'max', 'required')) ELSE false END)
                   OR coalesce(jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'unit'), 'missing') <> 'string'
                   OR coalesce(char_length(btrim(fl -> 'qc' -> 'measurement' ->> 'unit')), 0) NOT BETWEEN 1 AND 20
                   OR coalesce(jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'required'), 'missing') <> 'boolean'
                   OR (fl -> 'qc' -> 'measurement' ? 'min' AND jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'min') NOT IN ('number', 'null'))
                   OR (fl -> 'qc' -> 'measurement' ? 'max' AND jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'max') NOT IN ('number', 'null'))
                   OR (jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'min') IS DISTINCT FROM 'number'
                       AND jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'max') IS DISTINCT FROM 'number')
                   OR (CASE WHEN jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'min') = 'number'
                             AND jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'max') = 'number'
                            THEN (fl -> 'qc' -> 'measurement' ->> 'min')::numeric > (fl -> 'qc' -> 'measurement' ->> 'max')::numeric
                            ELSE false END)))
              OR coalesce(fl ->> 'type', '') <> 'check'
              OR (coalesce(fl ->> 'required', 'false') <> 'true' AND coalesce(fl -> 'qc' ->> 'optional', 'false') <> 'true')
              OR (coalesce(fl -> 'qc' ->> 'optional', 'false') = 'true' AND (fl -> 'qc' ->> 'severity') = 'critical')
              OR coalesce(fl ->> 'photo', 'none') <> 'required'
              OR ((fl -> 'qc' ->> 'severity') = 'critical' AND (fl -> 'qc' ->> 'on_fail') = 'none')
              OR ((fl -> 'qc' ->> 'on_fail') IN ('snag', 'snag_ncr') AND (
                    coalesce(fl -> 'qc' ->> 'snag_type_code', '') !~ '^[A-Z][A-Z0-9_]{1,30}$'
                    OR coalesce(fl -> 'qc' ->> 'snag_scope', '') NOT IN ('CW', 'TE')
                    OR NOT EXISTS (SELECT 1 FROM public.snag_types st WHERE st.code = fl -> 'qc' ->> 'snag_type_code' AND st.is_active
                                   AND (st.stream IS NULL OR st.stream = fl -> 'qc' ->> 'snag_scope'))))
              OR ((fl -> 'qc' ->> 'on_fail') IN ('ncr', 'snag_ncr') AND (
                    coalesce(fl -> 'qc' ->> 'ncr_stage', '') NOT IN ('CW QC', 'TE QC', 'CW PAC', 'CW FAC', 'TE PAC', 'TE FAC')
                    OR coalesce(jsonb_typeof(fl -> 'qc' -> 'ncr_target_days'), 'missing') <> 'number'
                    OR coalesce(fl -> 'qc' ->> 'ncr_target_days', '') !~ '^([0-9]|[1-9][0-9]|[12][0-9][0-9]|3[0-5][0-9]|36[0-5])$'))))
         OR ((fl ->> 'type') = 'choice' AND ((CASE WHEN jsonb_typeof(fl -> 'options') = 'array' THEN jsonb_array_length(fl -> 'options') ELSE -1 END) NOT BETWEEN 2 AND 20
              OR (CASE WHEN jsonb_typeof(fl -> 'options') = 'array' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(fl -> 'options') o WHERE jsonb_typeof(o) <> 'string' OR coalesce(char_length(btrim(o #>> '{}')), 0) NOT BETWEEN 1 AND 60) ELSE false END)))
         OR (coalesce(fl ->> 'type', '') <> 'choice' AND jsonb_typeof(fl -> 'options') = 'array' AND jsonb_array_length(fl -> 'options') <> 0) THEN
        PERFORM public.wfe_err1('/forms', 'invalid', 'Each field is {key, label_en (1 to 80), label_ar, type text|longtext|number|yesno|choice|check, required, photo none|optional|required (check only), options (2 to 20 texts for choice, else empty)}.');
      END IF;
      IF (fl ->> 'key') = ANY (keys) THEN PERFORM public.wfe_err1('/forms', 'invalid', 'A field key is used once in a form.'); END IF;
      keys := keys || (fl ->> 'key');
      IF fl ? 'qc' THEN has_qc := true; END IF;
    END LOOP;
    IF f ? 'quality' AND coalesce(f -> 'quality' ->> 'enabled', 'true') = 'true' AND NOT has_qc THEN
      PERFORM public.wfe_err1('/forms', 'qc_no_control_points', 'Quality is enabled but the form has no KCP/Smart QC control point: add a point or switch quality off.');
    END IF;
    n := n + 1;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('field.forms', '{"forms": []}'::jsonb, 'Field forms (1496). Changed only through admin_set_field_forms.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'field.forms' FOR UPDATE;
  cur := public.field_forms_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('field.forms') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = jsonb_build_object('forms', p_body -> 'forms') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the field forms.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('forms', p_body -> 'forms'), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'field.forms';
  res := public.field_forms_state();
  PERFORM public.log_audit_write('field_forms_update', 'setting', 'field.forms', cur, public.field_forms_cfg(), btrim(p_reason));
  RETURN res;
END $$;


DROP FUNCTION IF EXISTS field_form_submit(uuid, uuid, text, jsonb, text, text, timestamptz, jsonb);

CREATE OR REPLACE FUNCTION field_form_submit(p_site uuid, p_client uuid, p_form text, p_answers jsonb, p_signature text, p_signer text, p_captured timestamptz, p_photos jsonb DEFAULT '{}'::jsonb, p_links jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); regs int[]; reg int; frm jsonb; r public.field_form_submissions%ROWTYPE; fl jsonb; pk text; pv text;
        q jsonb; n_points int := 0; n_failed int := 0; n_inspected int := 0; n_passed int := 0; n_critical_failed int := 0;
        blocked boolean := false; recipients uuid[]; sampled boolean; res text; meas numeric; cmt text;
        pt_id uuid; st public.snag_types%ROWTYPE; sev text; sid uuid; nid uuid; ent uuid; lbl text; descr text;
        n_snags int := 0; n_ncrs int := 0; followups jsonb := '[]'::jsonb; qdef public.register_definitions%ROWTYPE; ndata jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_site;
  IF reg IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (reg = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO r FROM public.field_form_submissions WHERE client_id = p_client;
  IF FOUND THEN
    IF r.submitted_by <> a OR r.site_id <> p_site THEN PERFORM public.wf_err('action_forbidden'); END IF;
    RETURN jsonb_build_object('id', r.id, 'replayed', true, 'submitted_at', r.submitted_at,
      'qc_points', (SELECT count(*) FROM public.field_form_qc_points WHERE submission_id = r.id),
      'qc_failed', (SELECT count(*) FROM public.field_form_qc_points WHERE submission_id = r.id AND result = 'fail'),
      'snags_created', (SELECT count(*) FROM public.field_form_qc_points WHERE submission_id = r.id AND snag_id IS NOT NULL),
      'ncrs_created', (SELECT count(*) FROM public.field_form_qc_points WHERE submission_id = r.id AND ncr_record_id IS NOT NULL),
      'followups', coalesce((SELECT jsonb_agg(jsonb_build_object('key', p.field_key, 'snag_id', p.snag_id, 'ncr_record_id', p.ncr_record_id) ORDER BY p.field_key)
        FROM public.field_form_qc_points p WHERE p.submission_id = r.id AND (p.snag_id IS NOT NULL OR p.ncr_record_id IS NOT NULL)), '[]'::jsonb));
  END IF;
  SELECT x INTO frm FROM jsonb_array_elements(public.field_forms_cfg() -> 'forms') x WHERE x ->> 'code' = p_form;
  IF frm IS NULL OR NOT (frm ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form_code', 'unknown_form', 'This form is not available.')));
  END IF;
  IF (frm ->> 'signature')::boolean AND (p_signature IS NULL OR coalesce(btrim(p_signer), '') = '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/signature', 'required', 'This form needs the signer name and a signature.')));
  END IF;
  IF p_photos IS NULL OR jsonb_typeof(p_photos) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/photos', 'invalid', 'Photos are an object of field key to image.')));
  END IF;
  FOR pk, pv IN SELECT key, value #>> '{}' FROM jsonb_each(p_photos) LOOP
    fl := NULL;
    SELECT x INTO fl FROM jsonb_array_elements(frm -> 'fields') x WHERE x ->> 'key' = pk AND x ->> 'type' = 'check' AND coalesce(x ->> 'photo', 'none') <> 'none';
    IF fl IS NULL OR pv IS NULL OR pv NOT LIKE 'data:image/jpeg;base64,%' OR char_length(pv) > 400000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/photos/' || pk, 'invalid', 'A JPEG photo of a checklist item that takes one.')));
    END IF;
  END LOOP;
  FOR fl IN SELECT x FROM jsonb_array_elements(frm -> 'fields') x WHERE x ->> 'type' = 'check' AND x ->> 'photo' = 'required' LOOP
    IF (p_answers -> (fl ->> 'key')) = 'true'::jsonb AND NOT (p_photos ? (fl ->> 'key')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/photos/' || (fl ->> 'key'), 'required', 'This ticked item needs a photo.')));
    END IF;
  END LOOP;
  -- ISDP-05: every KCP/Smart QC control point is answered pass/fail and
  -- carries its photo, pass or fail; configured links are required.
  q := coalesce(frm -> 'quality', '{}'::jsonb);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(frm -> 'fields') x WHERE x ? 'qc') THEN
    IF coalesce((q ->> 'enabled')::boolean, true) = false THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form_code', 'qc_disabled', 'Quality control points are disabled for this form.')));
    END IF;
    IF coalesce((q ->> 'require_task')::boolean, false) AND coalesce(p_links ->> 'task_id', '') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/task_id', 'required', 'A linked task is required.')));
    END IF;
    IF coalesce((q ->> 'require_work_order')::boolean, false) AND coalesce(btrim(p_links ->> 'work_order_ref'), '') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/work_order_ref', 'required', 'A linked work order is required.')));
    END IF;
    IF coalesce((q ->> 'require_acceptance')::boolean, false) AND coalesce(p_links ->> 'acceptance_record_id', '') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/acceptance_record_id', 'required', 'A linked acceptance record is required.')));
    END IF;
    FOR fl IN SELECT x FROM jsonb_array_elements(frm -> 'fields') x WHERE x ? 'qc' LOOP
      sampled := jsonb_typeof(p_answers -> (fl ->> 'key')) = 'boolean'
        OR coalesce((q ->> 'sample_rate_pct')::int, 100) >= 100
        OR (fl -> 'qc' ->> 'severity') = 'critical'
        OR coalesce((fl -> 'qc' ->> 'blocking')::boolean, false)
        OR (coalesce((q ->> 'sample_rate_pct')::int, 100) > 0 AND (coalesce((SELECT (sum(ascii(substr(p_client::text || ':' || (fl ->> 'key'), i, 1))::numeric
                * power(31::numeric, char_length(p_client::text || ':' || (fl ->> 'key')) - i)) % 100)::int
              FROM generate_series(1, char_length(p_client::text || ':' || (fl ->> 'key'))) i), 0)
            < coalesce((q ->> 'sample_rate_pct')::int, 100)));
      IF NOT sampled THEN CONTINUE; END IF;
      IF jsonb_typeof(p_answers -> (fl ->> 'key')) IS DISTINCT FROM 'boolean' THEN
        IF coalesce((fl -> 'qc' ->> 'optional')::boolean, false) THEN CONTINUE; END IF;
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/answers/' || (fl ->> 'key'), 'required', 'Every required control point is answered pass or fail.')));
      END IF;
      IF NOT (p_photos ? (fl ->> 'key')) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/photos/' || (fl ->> 'key'), 'required', 'Every answered control point needs a photo.')));
      END IF;
      meas := CASE WHEN jsonb_typeof(p_answers -> ((fl ->> 'key') || '__measurement')) = 'number'
                   THEN (p_answers ->> ((fl ->> 'key') || '__measurement'))::numeric END;
      IF coalesce((fl -> 'qc' -> 'measurement' ->> 'required')::boolean, false) AND meas IS NULL THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/answers/' || (fl ->> 'key') || '__measurement', 'required', 'This control point needs its measurement.')));
      END IF;
      res := CASE WHEN (p_answers -> (fl ->> 'key')) = 'true'::jsonb
                   AND NOT (meas IS NOT NULL AND fl -> 'qc' -> 'measurement' IS NOT NULL AND fl -> 'qc' -> 'measurement' <> 'null'::jsonb
                            AND (meas < coalesce((fl -> 'qc' -> 'measurement' ->> 'min')::numeric, '-Infinity'::numeric)
                                 OR meas > coalesce((fl -> 'qc' -> 'measurement' ->> 'max')::numeric, 'Infinity'::numeric)))
                  THEN 'pass' ELSE 'fail' END;
      cmt := nullif(btrim(coalesce(p_answers ->> ((fl ->> 'key') || '__comment'), '')), '');
      IF res = 'fail' AND coalesce((fl -> 'qc' ->> 'comment_required_on_fail')::boolean, true) AND cmt IS NULL THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/answers/' || (fl ->> 'key') || '__comment', 'required', 'A failed control point needs its comment.')));
      END IF;
      -- A failed point creates its Snag/NCR at once: the configured type,
      -- stream, severity and register must still be usable, else the
      -- submission is refused here instead of dropping the follow-up.
      IF res = 'fail' AND coalesce(fl -> 'qc' ->> 'on_fail', 'none') <> 'none' THEN
        IF public.qc_severity_code(fl -> 'qc' ->> 'severity') IS NULL THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/answers/' || (fl ->> 'key'), 'qc_severity_inactive', 'The severity of this control point is not an active snag severity.')));
        END IF;
        IF (fl -> 'qc' ->> 'on_fail') IN ('snag', 'snag_ncr') AND NOT EXISTS (
            SELECT 1 FROM public.snag_types st2 WHERE st2.code = fl -> 'qc' ->> 'snag_type_code' AND st2.is_active
              AND coalesce(fl -> 'qc' ->> 'snag_scope', '') IN ('CW', 'TE')
              AND (st2.stream IS NULL OR st2.stream = fl -> 'qc' ->> 'snag_scope')) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/answers/' || (fl ->> 'key'), 'qc_snag_type_unavailable', 'The snag type configured for this control point is missing, inactive or of another stream.')));
        END IF;
        IF (fl -> 'qc' ->> 'on_fail') IN ('ncr', 'snag_ncr') AND (
            coalesce(fl -> 'qc' ->> 'ncr_stage', '') NOT IN ('CW QC', 'TE QC', 'CW PAC', 'CW FAC', 'TE PAC', 'TE FAC')
            OR coalesce(fl -> 'qc' ->> 'ncr_target_days', '') !~ '^([0-9]|[1-9][0-9]|[12][0-9][0-9]|3[0-5][0-9]|36[0-5])$'
            OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'quality' AND d.is_active AND d.enabled)
            OR NOT public.reg_scope_ok('quality', p_site)) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/answers/' || (fl ->> 'key'), 'qc_ncr_unavailable', 'The Quality register cannot take the NCR of this control point (stage, register or site scope).')));
        END IF;
      END IF;
    END LOOP;
    IF nullif(p_links ->> 'task_id', '') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.task_instances t WHERE t.id = (p_links ->> 'task_id')::uuid AND t.site_id = p_site) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/task_id', 'unknown_task', 'The linked task is not on this site.')));
    END IF;
    IF nullif(p_links ->> 'acceptance_record_id', '') IS NOT NULL AND NOT (CASE
        WHEN (p_links ->> 'acceptance_record_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        THEN EXISTS (SELECT 1 FROM public.register_records rr
                     WHERE rr.id = (p_links ->> 'acceptance_record_id')::uuid
                       AND rr.register_key = 'acceptance_tests' AND rr.site_id = p_site)
        ELSE false END) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/acceptance_record_id', 'unknown_acceptance_record', 'The linked acceptance record is not an acceptance record of this site.')));
    END IF;
    IF nullif(p_links ->> 'rework_of_submission_id', '') IS NOT NULL AND NOT (CASE
        WHEN (p_links ->> 'rework_of_submission_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        THEN EXISTS (SELECT 1 FROM public.field_form_submissions fs
                     WHERE fs.id = (p_links ->> 'rework_of_submission_id')::uuid
                       AND fs.site_id = p_site AND fs.form_code = p_form)
        ELSE false END) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/rework_of_submission_id', 'unknown_rework_submission', 'The reworked submission is not a submission of this form on this site.')));
    END IF;
  END IF;
  INSERT INTO public.field_form_submissions (client_id, form_code, site_id, region_id, answers, signature, signer_name, captured_at, submitted_by)
  VALUES (p_client, p_form, p_site, reg, p_answers, p_signature, nullif(btrim(p_signer), ''), p_captured, a)
  RETURNING * INTO r;
  INSERT INTO public.field_form_photos (submission_id, field_key, image) SELECT r.id, key, value #>> '{}' FROM jsonb_each(p_photos);
  FOR fl IN SELECT x FROM jsonb_array_elements(frm -> 'fields') x WHERE x ? 'qc' LOOP
    sampled := jsonb_typeof(p_answers -> (fl ->> 'key')) = 'boolean'
      OR coalesce((q ->> 'sample_rate_pct')::int, 100) >= 100
      OR (fl -> 'qc' ->> 'severity') = 'critical'
      OR coalesce((fl -> 'qc' ->> 'blocking')::boolean, false)
      OR (coalesce((q ->> 'sample_rate_pct')::int, 100) > 0 AND (coalesce((SELECT (sum(ascii(substr(p_client::text || ':' || (fl ->> 'key'), i, 1))::numeric
                * power(31::numeric, char_length(p_client::text || ':' || (fl ->> 'key')) - i)) % 100)::int
              FROM generate_series(1, char_length(p_client::text || ':' || (fl ->> 'key'))) i), 0)
            < coalesce((q ->> 'sample_rate_pct')::int, 100)));
    meas := CASE WHEN jsonb_typeof(p_answers -> ((fl ->> 'key') || '__measurement')) = 'number'
                 THEN (p_answers ->> ((fl ->> 'key') || '__measurement'))::numeric END;
    cmt := nullif(btrim(coalesce(p_answers ->> ((fl ->> 'key') || '__comment'), '')), '');
    IF NOT sampled OR jsonb_typeof(p_answers -> (fl ->> 'key')) IS DISTINCT FROM 'boolean' THEN
      res := 'skipped';
    ELSE
      res := CASE WHEN (p_answers -> (fl ->> 'key')) = 'true'::jsonb
                   AND NOT (meas IS NOT NULL AND fl -> 'qc' -> 'measurement' IS NOT NULL AND fl -> 'qc' -> 'measurement' <> 'null'::jsonb
                            AND (meas < coalesce((fl -> 'qc' -> 'measurement' ->> 'min')::numeric, '-Infinity'::numeric)
                                 OR meas > coalesce((fl -> 'qc' -> 'measurement' ->> 'max')::numeric, 'Infinity'::numeric)))
                  THEN 'pass' ELSE 'fail' END;
    END IF;
    INSERT INTO public.field_form_qc_points
      (submission_id, site_id, region_id, field_key, kind, severity, blocking, result, status, followup_action,
       measurement, measurement_unit, comment, sampled, template_version, point_snapshot, quality_snapshot,
       rework_of_submission_id, executor_id, task_id, work_order_ref, acceptance_record_id)
    VALUES (r.id, p_site, reg, fl ->> 'key', fl -> 'qc' ->> 'kind', fl -> 'qc' ->> 'severity',
      coalesce((fl -> 'qc' ->> 'blocking')::boolean, false), res,
      CASE WHEN res = 'skipped' THEN 'skipped' ELSE 'pending' END,
      CASE WHEN res = 'fail' THEN coalesce(fl -> 'qc' ->> 'on_fail', 'none') ELSE 'none' END,
      meas, nullif(btrim(coalesce(fl -> 'qc' -> 'measurement' ->> 'unit', '')), ''), cmt, sampled,
      public.settings_etag('field.forms'), fl, q,
      nullif(p_links ->> 'rework_of_submission_id', '')::uuid,
      a, nullif(p_links ->> 'task_id', '')::uuid, nullif(btrim(p_links ->> 'work_order_ref'), ''),
      nullif(p_links ->> 'acceptance_record_id', '')::uuid)
    RETURNING id INTO pt_id;
    n_points := n_points + 1;
    IF res = 'fail' AND coalesce(fl -> 'qc' ->> 'on_fail', 'none') <> 'none' THEN
      sid := NULL; nid := NULL;
      lbl := coalesce(nullif(btrim(fl ->> 'label_en'), ''), fl ->> 'key');
      descr := (CASE WHEN fl -> 'qc' ->> 'kind' = 'kcp' THEN 'KCP' ELSE 'Smart QC' END)
        || ' control point "' || lbl || '" (' || (fl ->> 'key') || ') of form ' || p_form
        || ' failed on submission ' || r.id::text || '; the photo evidence is on that submission.'
        || coalesce(' Measurement ' || meas::text || ' ' || nullif(btrim(coalesce(fl -> 'qc' -> 'measurement' ->> 'unit', '')), '') || '.', '')
        || coalesce(' Comment: ' || cmt, '')
        || coalesce(' Work order ' || nullif(btrim(p_links ->> 'work_order_ref'), '') || '.', '')
        || coalesce(' Acceptance record ' || nullif(p_links ->> 'acceptance_record_id', '') || '.', '');
      sev := public.qc_severity_code(fl -> 'qc' ->> 'severity');
      IF (fl -> 'qc' ->> 'on_fail') IN ('snag', 'snag_ncr') THEN
        SELECT * INTO st FROM public.snag_types WHERE code = fl -> 'qc' ->> 'snag_type_code' AND is_active;
        INSERT INTO public.snags (site_id, region_id, task_id, snag_type_id, scope, description, title, severity, status, raised_by, found_by, raised_at, updated_at)
        VALUES (p_site, reg, nullif(p_links ->> 'task_id', '')::uuid, st.id, fl -> 'qc' ->> 'snag_scope', descr,
          left((CASE WHEN fl -> 'qc' ->> 'kind' = 'kcp' THEN 'KCP' ELSE 'Smart QC' END) || ' failed: ' || lbl, 200),
          sev, 'open', public.system_user_id(), a, clock_timestamp(), clock_timestamp())
        RETURNING id INTO sid;
        INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
        VALUES ('snag_raise', 'snag', sid::text, p_site, reg, NULL, public.qc_snag_snap(sid),
          'automatic, failed control point ' || (fl ->> 'key') || ' of form ' || p_form, public.system_user_id());
        PERFORM public.qc_notify_level(sid, 'entry', NULL, 'snag_raised', 'A snag waits for photos of the fix');
        n_snags := n_snags + 1;
      END IF;
      IF (fl -> 'qc' ->> 'on_fail') IN ('ncr', 'snag_ncr') THEN
        SELECT * INTO qdef FROM public.register_definitions WHERE register_key = 'quality';
        ent := gen_random_uuid();
        ndata := public.reg_merge_data('{}'::jsonb, public.reg_clean_data('quality', jsonb_build_object(
          'record_code', 'NCR-QC-' || upper(substr(md5(r.id::text || ':' || (fl ->> 'key')), 1, 12)),
          'stage', fl -> 'qc' ->> 'ncr_stage',
          'point_type', CASE WHEN fl -> 'qc' ->> 'kind' = 'kcp' THEN 'Hold' ELSE 'Witness' END,
          'description', left(descr, 2000), 'severity', sev,
          'raised_date', current_date::text,
          'target_date', (current_date + coalesce((fl -> 'qc' ->> 'ncr_target_days')::int, 0))::text,
          'result', 'Fail',
          'linked_record', coalesce(sid::text, r.id::text),
          'remark', 'Created automatically at the failure of control point ' || (fl ->> 'key') || ' of form ' || p_form || '.')));
        INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, custom, created_by, level_opened_at)
        VALUES (ent, 'quality', 'ncr', p_site, reg, false, qdef.approval_levels, ndata, '{}'::jsonb, public.system_user_id(), now())
        RETURNING id INTO nid;
        PERFORM public.reg_step(nid, 1, 'create', public.system_user_id(), NULL, NULL, 'entry', false, false);
        PERFORM public.reg_audit('register_record_create', nid, NULL, public.reg_snap(nid),
          'automatic, failed control point ' || (fl ->> 'key') || ' of form ' || p_form);
        n_ncrs := n_ncrs + 1;
      END IF;
      IF sid IS NOT NULL OR nid IS NOT NULL THEN
        UPDATE public.field_form_qc_points SET snag_id = sid, ncr_record_id = nid WHERE id = pt_id;
        followups := followups || jsonb_build_array(jsonb_build_object('key', fl ->> 'key', 'snag_id', sid, 'ncr_record_id', nid));
      END IF;
    END IF;
    IF res <> 'skipped' THEN
      n_inspected := n_inspected + 1;
      IF res = 'pass' THEN n_passed := n_passed + 1; ELSE n_failed := n_failed + 1; END IF;
      IF res = 'fail' AND (fl -> 'qc' ->> 'severity') = 'critical' THEN n_critical_failed := n_critical_failed + 1; END IF;
      IF coalesce((fl -> 'qc' ->> 'blocking')::boolean, false) THEN blocked := true; END IF;
    END IF;
  END LOOP;
  IF n_inspected > 0 AND (n_passed * 100.0 / n_inspected) < coalesce((q ->> 'min_pass_rate_pct')::int, 0) THEN blocked := true; END IF;
  IF n_critical_failed > coalesce((q ->> 'max_critical_failed')::int, 0) THEN blocked := true; END IF;
  IF n_points > 0 AND coalesce((q ->> 'notify_on_submit')::boolean, true) THEN
    SELECT array_agg(x) INTO recipients FROM public.notify_admin_ids() x WHERE x <> a;
    IF recipients IS NOT NULL THEN
      PERFORM public.notify_emit(recipients, 'quality_qc_submitted',
        'KCP/Smart QC submitted: ' || n_points || ' point(s), ' || n_failed || ' failed',
        'Control points wait for an independent approve/reject decision.'
          || CASE WHEN n_snags + n_ncrs > 0 THEN ' Created at the failure: ' || n_snags || ' Snag(s), ' || n_ncrs || ' NCR record(s), linked from their points.' ELSE '' END,
        '/field', nullif(p_links ->> 'task_id', '')::uuid, reg, 'quality', 'none', NULL);
    END IF;
    IF n_snags + n_ncrs > 0 THEN
      SELECT array_agg(DISTINCT x) INTO recipients FROM (
        SELECT h.user_id AS x FROM public.reg_entry_holders('quality', reg) h
        UNION SELECT y FROM public.notify_admin_ids() y
          WHERE NOT EXISTS (SELECT 1 FROM public.reg_entry_holders('quality', reg))) u WHERE x <> a;
      IF recipients IS NOT NULL THEN
        PERFORM public.notify_emit(recipients, 'quality_qc_followup',
          'Snag/NCR created from a failed control point: ' || n_snags || ' Snag(s), ' || n_ncrs || ' NCR record(s)',
          'A KCP/Smart QC point failed and its follow-up record was created at once and linked from the point.',
          CASE WHEN n_ncrs > 0 THEN '/registers/quality' ELSE '/field' END,
          nullif(p_links ->> 'task_id', '')::uuid, reg, 'quality', 'none', NULL);
      END IF;
    END IF;
  END IF;
  PERFORM public.log_audit_write('field_form_submitted', 'field_form', r.id::text, NULL,
    jsonb_build_object('form', p_form, 'signed', p_signature IS NOT NULL,
      'photos', (SELECT count(*) FROM jsonb_object_keys(p_photos)),
      'qc_points', n_points, 'qc_failed', n_failed, 'acceptance_blocked', blocked,
      'snags_created', n_snags, 'ncrs_created', n_ncrs, 'followups', followups),
    'field form', p_site, reg);
  RETURN jsonb_build_object('id', r.id, 'replayed', false, 'submitted_at', r.submitted_at,
    'qc_points', n_points, 'qc_failed', n_failed, 'acceptance_blocked', blocked,
    'snags_created', n_snags, 'ncrs_created', n_ncrs, 'followups', followups);
END $$;

CREATE OR REPLACE FUNCTION field_form_qc_state(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; qregs int[]; aregs int[]; can_note boolean; f public.field_form_submissions%ROWTYPE; frm jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.field_form_submissions WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  -- Readable with the sites view, the Quality view, or the Quality approve
  -- right in the region (the decider needs no extra sites right); the
  -- decision note itself only with the Quality view or approve right.
  regs := public.wf_actor_regions('sites', 'view');
  qregs := public.wf_actor_regions('quality', 'view');
  aregs := public.wf_actor_regions('quality', 'approve');
  IF NOT ((regs IS NULL OR f.region_id = ANY (regs))
       OR (qregs IS NULL OR f.region_id = ANY (qregs))
       OR (aregs IS NULL OR f.region_id = ANY (aregs))) THEN PERFORM public.wf_err('not_found'); END IF;
  can_note := (qregs IS NULL OR f.region_id = ANY (qregs))
           OR (aregs IS NULL OR f.region_id = ANY (aregs));
  SELECT x INTO frm FROM jsonb_array_elements(public.field_forms_cfg() -> 'forms') x WHERE x ->> 'code' = f.form_code;
  RETURN jsonb_build_object(
    'id', f.id, 'form_code', f.form_code, 'site_id', f.site_id, 'region_id', f.region_id,
    'executor_id', f.submitted_by, 'submitted_at', f.submitted_at,
    'quality', coalesce((SELECT p.quality_snapshot FROM public.field_form_qc_points p
                          WHERE p.submission_id = p_id AND p.quality_snapshot <> '{}'::jsonb LIMIT 1),
                         frm -> 'quality', '{}'::jsonb),
    'points', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'key', p.field_key, 'kind', p.kind, 'severity', p.severity, 'blocking', p.blocking,
        'result', p.result, 'status', p.status, 'followup', p.followup_action,
        'measurement', p.measurement, 'measurement_unit', p.measurement_unit,
        'comment', p.comment, 'sampled', p.sampled,
        'template_version', p.template_version, 'point_snapshot', p.point_snapshot,
        'rework_of_submission_id', p.rework_of_submission_id,
        'task_id', p.task_id, 'work_order_ref', p.work_order_ref,
        'acceptance_record_id', p.acceptance_record_id,
        'snag_id', p.snag_id, 'ncr_record_id', p.ncr_record_id,
        'decided_by', p.decided_by, 'decided_at', p.decided_at, 'decision_note', CASE WHEN can_note THEN p.decision_note END,
        'submitted_at', p.created_at) ORDER BY p.field_key)
      FROM public.field_form_qc_points p WHERE p.submission_id = p_id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION field_form_qc_decide(p_id uuid, p_key text, p_decision text, p_note text,
  p_snag uuid DEFAULT NULL, p_ncr uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); p public.field_form_qc_points%ROWTYPE; f public.field_form_submissions%ROWTYPE; frm jsonb; q jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_decision NOT IN ('approve', 'reject', 'rework') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/decision', 'invalid', 'Approve, reject or rework.')));
  END IF;
  SELECT * INTO p FROM public.field_form_qc_points WHERE submission_id = p_id AND field_key = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO f FROM public.field_form_submissions WHERE id = p_id;
  SELECT x INTO frm FROM jsonb_array_elements(public.field_forms_cfg() -> 'forms') x WHERE x ->> 'code' = f.form_code;
  q := coalesce(nullif(p.quality_snapshot, '{}'::jsonb), frm -> 'quality', '{}'::jsonb);
  PERFORM public.reg_require_grant('quality', p.region_id, 'approve');
  IF (coalesce((q ->> 'independent_approver')::boolean, true) OR p.severity = 'critical') AND a = p.executor_id THEN
    PERFORM public.wf_err('self_approval_forbidden', jsonb_build_object('detail', 'The executor of a control point does not approve it: somebody else decides.'));
  END IF;
  IF p.status <> 'pending' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A decided control point is not decided again.'));
  END IF;
  IF p_decision = 'approve' AND p.result = 'fail' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A failed control point is never approved; reject it and follow the Snag/NCR chain.'));
  END IF;
  IF p_decision IN ('reject', 'rework') AND coalesce(btrim(p_note), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/note', 'required', 'A rejection or rework decision needs a note.')));
  END IF;
  IF p_snag IS NOT NULL AND p.snag_id IS NOT NULL AND p_snag <> p.snag_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/snag_id', 'qc_followup_already_created', 'This point already created its Snag at the failure; the link is not replaced.')));
  END IF;
  IF p_ncr IS NOT NULL AND p.ncr_record_id IS NOT NULL AND p_ncr <> p.ncr_record_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/ncr_record_id', 'qc_followup_already_created', 'This point already created its NCR record at the failure; the link is not replaced.')));
  END IF;
  IF p_snag IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.snags WHERE id = p_snag AND site_id = p.site_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/snag_id', 'invalid', 'No such Snag on this site.')));
  END IF;
  IF p_ncr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_records WHERE id = p_ncr AND register_key = 'quality' AND record_type = 'ncr' AND site_id = p.site_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/ncr_record_id', 'invalid', 'No such Quality NCR record on this site.')));
  END IF;
  UPDATE public.field_form_qc_points SET
    status = CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'rework' THEN 'rework' ELSE 'rejected' END,
    decided_by = a, decided_at = now(), decision_note = nullif(btrim(p_note), ''),
    snag_id = coalesce(p_snag, snag_id), ncr_record_id = coalesce(p_ncr, ncr_record_id)
  WHERE id = p.id;
  IF coalesce((q ->> 'notify_on_decision')::boolean, true) AND p.executor_id <> a THEN
    PERFORM public.notify_emit(ARRAY[p.executor_id], 'quality_qc_decided',
      'Control point ' || p.field_key || ' ' || CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'rework' THEN 'sent back for rework' ELSE 'rejected' END,
      nullif(btrim(p_note), ''), '/field', p.task_id, p.region_id, 'quality', 'none', NULL);
  END IF;
  PERFORM public.log_audit_write('field_form_qc_decided', 'field_form', p_id::text, NULL,
    jsonb_build_object('field_key', p_key, 'decision', p_decision, 'result', p.result,
      'snag_id', p_snag, 'ncr_record_id', p_ncr), 'quality control point', p.site_id, p.region_id);
  RETURN public.field_form_qc_state(p_id);
END $$;

CREATE OR REPLACE FUNCTION field_form_qc_report(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; qregs int[]; aregs int[]; reg int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_site;
  IF reg IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  qregs := public.wf_actor_regions('quality', 'view');
  aregs := public.wf_actor_regions('quality', 'approve');
  IF NOT ((regs IS NULL OR reg = ANY (regs))
       OR (qregs IS NULL OR reg = ANY (qregs))
       OR (aregs IS NULL OR reg = ANY (aregs))) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  -- Each point carries the decision SLA pinned in its own quality
  -- snapshot (decision_sla_days at submit, default 3) and its own delay:
  -- overdue once a pending point waits past that SLA.
  RETURN jsonb_build_object('points', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'key', p.field_key, 'kind', p.kind, 'severity', p.severity, 'blocking', p.blocking,
      'result', p.result, 'status', p.status, 'followup', p.followup_action,
      'measurement', p.measurement, 'measurement_unit', p.measurement_unit, 'sampled', p.sampled,
      'snag_id', p.snag_id, 'ncr_record_id', p.ncr_record_id,
      'task_id', p.task_id, 'work_order_ref', p.work_order_ref,
      'acceptance_record_id', p.acceptance_record_id, 'submitted_at', p.created_at,
      'sla_days', p.sla_days,
      'overdue', p.status = 'pending' AND p.created_at < now() - make_interval(days => p.sla_days),
      'overdue_days', CASE WHEN p.status = 'pending'
        THEN greatest(0, floor(extract(epoch FROM now() - p.created_at) / 86400)::int - p.sla_days)
        ELSE 0 END)
      ORDER BY p.created_at DESC)
    FROM (SELECT *,
            CASE WHEN quality_snapshot ->> 'decision_sla_days' ~ '^[0-9]{1,3}$'
                 THEN least(365, (quality_snapshot ->> 'decision_sla_days')::int) ELSE 3 END AS sla_days
          FROM public.field_form_qc_points WHERE site_id = p_site
          ORDER BY created_at DESC LIMIT 500) p), '[]'::jsonb));
END $$;

-- The visible Dashboard quality card (ops_quality): live KCP/Smart QC
-- aggregate of the active, not cancelled sites in scope. The caller needs
-- the quality view; the passed scope is intersected with it again here, so
-- the door never widens what the dashboard service already narrowed.
-- Skipped (optional or sampled-out) points never block and are not in the
-- pass-rate denominator.
CREATE OR REPLACE FUNCTION field_form_qc_dashboard(p_scope int[] DEFAULT NULL, p_region int DEFAULT NULL, p_phase text[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; scope int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('quality', 'view');
  IF regs IS NOT NULL AND coalesce(array_length(regs, 1), 0) = 0 THEN
    RETURN jsonb_build_object('total', 0, 'kcp', 0, 'smart_qc', 0, 'pass', 0, 'fail', 0, 'pending', 0,
      'approved', 0, 'rejected', 0, 'rework', 0, 'skipped', 0, 'critical_failed', 0, 'blocking_open', 0,
      'snags_created', 0, 'ncrs_created', 0, 'pass_rate', NULL);
  END IF;
  scope := CASE WHEN p_scope IS NULL THEN regs WHEN regs IS NULL THEN p_scope
    ELSE ARRAY(SELECT x FROM unnest(p_scope) x WHERE x = ANY (regs)) END;
  RETURN (SELECT jsonb_build_object(
      'total', count(*)::int,
      'kcp', count(*) FILTER (WHERE p.kind = 'kcp')::int,
      'smart_qc', count(*) FILTER (WHERE p.kind = 'smart_qc')::int,
      'pass', count(*) FILTER (WHERE p.result = 'pass')::int,
      'fail', count(*) FILTER (WHERE p.result = 'fail')::int,
      'pending', count(*) FILTER (WHERE p.status = 'pending')::int,
      'approved', count(*) FILTER (WHERE p.status = 'approved')::int,
      'rejected', count(*) FILTER (WHERE p.status = 'rejected')::int,
      'rework', count(*) FILTER (WHERE p.status = 'rework')::int,
      'skipped', count(*) FILTER (WHERE p.status = 'skipped')::int,
      'critical_failed', count(*) FILTER (WHERE p.severity = 'critical' AND p.result = 'fail')::int,
      'blocking_open', count(*) FILTER (WHERE p.blocking AND p.status NOT IN ('approved', 'skipped'))::int,
      'snags_created', count(*) FILTER (WHERE p.snag_id IS NOT NULL)::int,
      'ncrs_created', count(*) FILTER (WHERE p.ncr_record_id IS NOT NULL)::int,
      'pass_rate', CASE WHEN count(*) FILTER (WHERE p.result <> 'skipped') > 0
        THEN round(count(*) FILTER (WHERE p.result = 'pass')::numeric * 1000
                   / count(*) FILTER (WHERE p.result <> 'skipped')) / 10 END)
    FROM public.field_form_qc_points p
    JOIN public.sites s ON s.id = p.site_id AND s.region_id = p.region_id
    WHERE s.is_active AND s.overall_status <> 'cancelled'
      AND (scope IS NULL OR p.region_id = ANY (scope))
      AND (p_region IS NULL OR p.region_id = p_region)
      AND (p_phase IS NULL OR coalesce(array_length(p_phase, 1), 0) = 0 OR s.project_phase = ANY (p_phase)));
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''field_form_qc_points''' IN def) = 0 THEN
    IF position('''field_form_photos''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''field_form_photos''', '''field_form_photos'', ''field_form_qc_points''');
  END IF;
END $$;

ALTER TABLE public.field_form_qc_points OWNER TO pmis_definer;
REVOKE ALL ON public.field_form_qc_points FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.field_form_qc_points TO pmis_definer;
GRANT SELECT, UPDATE ON public.field_form_qc_points TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['field_form_submit(uuid,uuid,text,jsonb,text,text,timestamptz,jsonb,jsonb)',
    'field_form_qc_state(uuid)', 'field_form_qc_decide(uuid,text,text,text,uuid,uuid)',
    'field_form_qc_report(uuid)', 'field_form_qc_dashboard(int[],int,text[])', 'field_form_qc_point_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION field_form_submit(uuid, uuid, text, jsonb, text, text, timestamptz, jsonb, jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_qc_state(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_qc_decide(uuid, text, text, text, uuid, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_qc_report(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_qc_dashboard(int[], int, text[]) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('kcp_smart_qc_applied', 'workflow', NULL,
        jsonb_build_object('table', 'field_form_qc_points',
          'doors', jsonb_build_array('field_form_submit', 'field_form_qc_state', 'field_form_qc_decide', 'field_form_qc_report', 'field_form_qc_dashboard')),
        'KCP and Smart QC control points with a mandatory photo per point (ISDP-05, migration 1510).');
