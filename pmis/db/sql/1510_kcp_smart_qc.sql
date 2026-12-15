-- 1510: KCP and Smart QC control points (ISDP-05), on the visit-checklist
-- field forms (1507) and the existing Quality register (qc/itp/snag/ncr).
-- Mirror: apps/api/prisma/migrations/1510_kcp_smart_qc/migration.sql (byte-identical).
--
-- WHAT. A `check` field of a field-form template may carry a `qc` setting
-- {kind: kcp|smart_qc, severity, on_fail: none|snag|ncr|snag_ncr, blocking,
-- optional, measurement {unit, min, max, required}, comment_required_on_fail};
-- the form may carry `quality` settings (independent approver, required
-- task/work-order/acceptance links, decision SLA, sampling rate, acceptance
-- limits, AI draft, notifications). A required control point is answered
-- pass/fail and always needs its photo, pass or fail; an optional point may
-- be skipped, and a sampled-out point is recorded skipped. The template
-- version and the point/quality snapshots are pinned on every row, so a
-- later template edit never changes a submitted point retroactively. On submit one field_form_qc_points row per point is written
-- (pending), a failed point records its Snag and/or NCR/CAPA follow-up, and
-- the central notification engine (notify_emit) tells the admins. Approval
-- is per point through field_form_qc_decide: Quality approve right in the
-- region, approver different from the executor, a failed point is never
-- approved, a rejection needs a note, and an existing Snag / Quality NCR
-- record may be linked. No parallel register or engine. Additive: forms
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
DECLARE cur jsonb; res jsonb; f jsonb; fl jsonb; codes text[] := '{}'; keys text[]; n int := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x <> 'forms')
     OR jsonb_typeof(p_body -> 'forms') <> 'array' OR jsonb_array_length(p_body -> 'forms') > 20 THEN
    PERFORM public.wfe_err1('/forms', 'invalid', 'Forms are a list of at most 20.');
  END IF;
  FOR f IN SELECT value FROM jsonb_array_elements(p_body -> 'forms') LOOP
    IF jsonb_typeof(f) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('code', 'name_en', 'name_ar', 'enabled', 'signature', 'fields', 'quality'))
       OR jsonb_typeof(f -> 'code') <> 'string' OR (f ->> 'code') !~ '^[a-z0-9_]{2,30}$'
       OR jsonb_typeof(f -> 'name_en') <> 'string' OR char_length(btrim(f ->> 'name_en')) NOT BETWEEN 1 AND 80
       OR jsonb_typeof(f -> 'name_ar') <> 'string' OR char_length(btrim(f ->> 'name_ar')) > 80
       OR jsonb_typeof(f -> 'enabled') <> 'boolean' OR jsonb_typeof(f -> 'signature') <> 'boolean'
       OR jsonb_typeof(f -> 'fields') <> 'array' OR jsonb_array_length(f -> 'fields') > 30 THEN
      PERFORM public.wfe_err1('/forms', 'invalid', 'Each form is {code (2 to 30 of a-z, 0-9, _), name_en (1 to 80), name_ar (up to 80), enabled, signature, fields (at most 30)}.');
    END IF;
    IF f ? 'quality' AND (jsonb_typeof(f -> 'quality') <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(f -> 'quality') x WHERE x NOT IN ('enabled', 'independent_approver', 'require_task', 'require_work_order', 'require_acceptance', 'decision_sla_days', 'sample_rate_pct', 'min_pass_rate_pct', 'max_critical_failed', 'ai_draft_enabled', 'notify_on_submit', 'notify_on_decision'))) THEN
      PERFORM public.wfe_err1('/forms', 'invalid', 'quality is the KCP/Smart QC settings object of a form.');
    END IF;
    IF (f ->> 'code') = ANY (codes) THEN PERFORM public.wfe_err1('/forms', 'invalid', 'A form code is used once.'); END IF;
    codes := codes || (f ->> 'code');
    keys := '{}';
    FOR fl IN SELECT value FROM jsonb_array_elements(f -> 'fields') LOOP
      IF jsonb_typeof(fl) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(fl) x WHERE x NOT IN ('key', 'label_en', 'label_ar', 'type', 'required', 'options', 'photo', 'qc'))
         OR jsonb_typeof(fl -> 'key') <> 'string' OR (fl ->> 'key') !~ '^[a-z0-9_]{2,30}$'
         OR jsonb_typeof(fl -> 'label_en') <> 'string' OR char_length(btrim(fl ->> 'label_en')) NOT BETWEEN 1 AND 80
         OR jsonb_typeof(fl -> 'label_ar') <> 'string' OR char_length(btrim(fl ->> 'label_ar')) > 80
         OR jsonb_typeof(fl -> 'type') <> 'string' OR (fl ->> 'type') NOT IN ('text', 'longtext', 'number', 'yesno', 'choice', 'check')
         OR jsonb_typeof(fl -> 'required') <> 'boolean'
         OR jsonb_typeof(fl -> 'options') <> 'array'
         OR (fl ? 'photo' AND (jsonb_typeof(fl -> 'photo') <> 'string' OR (fl ->> 'photo') NOT IN ('none', 'optional', 'required') OR ((fl ->> 'photo') <> 'none' AND (fl ->> 'type') <> 'check')))
         OR (fl ? 'qc' AND (jsonb_typeof(fl -> 'qc') <> 'object'
              OR EXISTS (SELECT 1 FROM jsonb_object_keys(fl -> 'qc') x WHERE x NOT IN ('kind', 'severity', 'on_fail', 'blocking', 'optional', 'measurement', 'comment_required_on_fail'))
              OR (fl -> 'qc' ->> 'kind') NOT IN ('kcp', 'smart_qc')
              OR (fl -> 'qc' ->> 'severity') NOT IN ('critical', 'major', 'minor')
              OR (fl -> 'qc' ->> 'on_fail') NOT IN ('none', 'snag', 'ncr', 'snag_ncr')
              OR jsonb_typeof(fl -> 'qc' -> 'blocking') <> 'boolean'
              OR (fl -> 'qc' ? 'optional' AND jsonb_typeof(fl -> 'qc' -> 'optional') <> 'boolean')
              OR (fl -> 'qc' ? 'comment_required_on_fail' AND jsonb_typeof(fl -> 'qc' -> 'comment_required_on_fail') <> 'boolean')
              OR (fl -> 'qc' ? 'measurement' AND fl -> 'qc' -> 'measurement' <> 'null'::jsonb AND (
                   jsonb_typeof(fl -> 'qc' -> 'measurement') <> 'object'
                   OR EXISTS (SELECT 1 FROM jsonb_object_keys(fl -> 'qc' -> 'measurement') x WHERE x NOT IN ('unit', 'min', 'max', 'required'))
                   OR coalesce(char_length(btrim(fl -> 'qc' -> 'measurement' ->> 'unit')), 0) NOT BETWEEN 1 AND 20
                   OR jsonb_typeof(fl -> 'qc' -> 'measurement' -> 'required') <> 'boolean'
                   OR (fl -> 'qc' -> 'measurement' -> 'min' IS NULL AND fl -> 'qc' -> 'measurement' -> 'max' IS NULL)
                   OR ((fl -> 'qc' -> 'measurement' ->> 'min')::numeric > (fl -> 'qc' -> 'measurement' ->> 'max')::numeric)))
              OR (fl ->> 'type') <> 'check'
              OR ((fl ->> 'required')::boolean IS NOT TRUE AND coalesce((fl -> 'qc' ->> 'optional')::boolean, false) IS NOT TRUE)
              OR (coalesce((fl -> 'qc' ->> 'optional')::boolean, false) AND (fl -> 'qc' ->> 'severity') = 'critical')
              OR coalesce(fl ->> 'photo', 'none') <> 'required'
              OR ((fl -> 'qc' ->> 'severity') = 'critical' AND (fl -> 'qc' ->> 'on_fail') = 'none')))
         OR ((fl ->> 'type') = 'choice' AND (jsonb_array_length(fl -> 'options') NOT BETWEEN 2 AND 20
              OR EXISTS (SELECT 1 FROM jsonb_array_elements(fl -> 'options') o WHERE jsonb_typeof(o) <> 'string' OR char_length(btrim(o #>> '{}')) NOT BETWEEN 1 AND 60)))
         OR ((fl ->> 'type') <> 'choice' AND jsonb_array_length(fl -> 'options') <> 0) THEN
        PERFORM public.wfe_err1('/forms', 'invalid', 'Each field is {key, label_en (1 to 80), label_ar, type text|longtext|number|yesno|choice|check, required, photo none|optional|required (check only), options (2 to 20 texts for choice, else empty)}.');
      END IF;
      IF (fl ->> 'key') = ANY (keys) THEN PERFORM public.wfe_err1('/forms', 'invalid', 'A field key is used once in a form.'); END IF;
      keys := keys || (fl ->> 'key');
    END LOOP;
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
      'qc_points', (SELECT count(*) FROM public.field_form_qc_points WHERE submission_id = r.id));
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
      sampled := coalesce((q ->> 'sample_rate_pct')::int, 100) >= 100
        OR (fl -> 'qc' ->> 'severity') = 'critical'
        OR coalesce((fl -> 'qc' ->> 'blocking')::boolean, false)
        OR (coalesce((q ->> 'sample_rate_pct')::int, 100) > 0
            AND (abs(hashtext(p_client::text || ':' || (fl ->> 'key'))) % 100)
                < coalesce((q ->> 'sample_rate_pct')::int, 100));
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
    END LOOP;
  END IF;
  INSERT INTO public.field_form_submissions (client_id, form_code, site_id, region_id, answers, signature, signer_name, captured_at, submitted_by)
  VALUES (p_client, p_form, p_site, reg, p_answers, p_signature, nullif(btrim(p_signer), ''), p_captured, a)
  RETURNING * INTO r;
  INSERT INTO public.field_form_photos (submission_id, field_key, image) SELECT r.id, key, value #>> '{}' FROM jsonb_each(p_photos);
  FOR fl IN SELECT x FROM jsonb_array_elements(frm -> 'fields') x WHERE x ? 'qc' LOOP
    sampled := coalesce((q ->> 'sample_rate_pct')::int, 100) >= 100
      OR (fl -> 'qc' ->> 'severity') = 'critical'
      OR coalesce((fl -> 'qc' ->> 'blocking')::boolean, false)
      OR (coalesce((q ->> 'sample_rate_pct')::int, 100) > 0
          AND (abs(hashtext(p_client::text || ':' || (fl ->> 'key'))) % 100)
              < coalesce((q ->> 'sample_rate_pct')::int, 100));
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
      nullif(p_links ->> 'acceptance_record_id', '')::uuid);
    n_points := n_points + 1;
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
        'Control points wait for an independent approve/reject decision. A failed point opens its Snag/NCR follow-up.',
        '/field', nullif(p_links ->> 'task_id', '')::uuid, reg, 'quality', 'none', NULL);
    END IF;
  END IF;
  PERFORM public.log_audit_write('field_form_submitted', 'field_form', r.id::text, NULL,
    jsonb_build_object('form', p_form, 'signed', p_signature IS NOT NULL,
      'photos', (SELECT count(*) FROM jsonb_object_keys(p_photos)),
      'qc_points', n_points, 'qc_failed', n_failed, 'acceptance_blocked', blocked),
    'field form', p_site, reg);
  RETURN jsonb_build_object('id', r.id, 'replayed', false, 'submitted_at', r.submitted_at,
    'qc_points', n_points, 'qc_failed', n_failed, 'acceptance_blocked', blocked);
END $$;

CREATE OR REPLACE FUNCTION field_form_qc_state(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; f public.field_form_submissions%ROWTYPE; frm jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.field_form_submissions WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (f.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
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
        'decided_by', p.decided_by, 'decided_at', p.decided_at, 'decision_note', p.decision_note,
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
  IF p_snag IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.snags WHERE id = p_snag) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/snag_id', 'invalid', 'No such Snag.')));
  END IF;
  IF p_ncr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_records WHERE id = p_ncr AND register_key = 'quality' AND record_type = 'ncr') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/ncr_record_id', 'invalid', 'No such Quality NCR record.')));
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
DECLARE regs int[]; reg int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_site;
  IF reg IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (reg = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN jsonb_build_object('sla_days', 3, 'points', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'key', p.field_key, 'kind', p.kind, 'severity', p.severity, 'blocking', p.blocking,
      'result', p.result, 'status', p.status, 'followup', p.followup_action,
      'measurement', p.measurement, 'measurement_unit', p.measurement_unit, 'sampled', p.sampled,
      'snag_id', p.snag_id, 'ncr_record_id', p.ncr_record_id,
      'task_id', p.task_id, 'work_order_ref', p.work_order_ref,
      'acceptance_record_id', p.acceptance_record_id, 'submitted_at', p.created_at)
      ORDER BY p.created_at DESC)
    FROM (SELECT * FROM public.field_form_qc_points WHERE site_id = p_site ORDER BY created_at DESC LIMIT 500) p), '[]'::jsonb));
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
    'field_form_qc_report(uuid)', 'field_form_qc_point_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION field_form_submit(uuid, uuid, text, jsonb, text, text, timestamptz, jsonb, jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_qc_state(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_qc_decide(uuid, text, text, text, uuid, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_qc_report(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('kcp_smart_qc_applied', 'workflow', NULL,
        jsonb_build_object('table', 'field_form_qc_points',
          'doors', jsonb_build_array('field_form_submit', 'field_form_qc_state', 'field_form_qc_decide', 'field_form_qc_report')),
        'KCP and Smart QC control points with a mandatory photo per point (ISDP-05, migration 1510).');
