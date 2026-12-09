-- 4126_baseline_writer: F-3 (joint review 2026-12-05). The baseline tables (0001) had no product writer: every grant was read-only, and the
-- `baseline` permission module (0013) had no API or screen behind it. PR #950's variance capture (migration 1440) needs approved versions to
-- exist. This migration adds the writer doors, the Master import path (mapping.csv line 22, column U first) and narrows the table rights of
-- the application role to read-only. Mirror: db/sql/4126_baseline_writer.sql (kept byte-identical).
--
--   1. Doors (SECURITY DEFINER, owner pmis_definer, PUBLIC closed; the five API doors executable by pmis_app, the three cores only by the
--      definer): baseline_version_create / baseline_entry_save / baseline_version_approve, gated by the `baseline` module (view for the
--      readers, edit for the writers; a region-filtered delegation writes only the sites of its regions, approve is global because a version
--      spans regions), with the house reason, validation and audit (wfe_audit). The cores bl_version_create_core / bl_entry_core /
--      bl_version_approve_core carry the rules so the Master import apply uses them without a second gate (the apply is the gate).
--   2. The rule of mapping.csv line 22: a milestone baseline follows the baseline of the previous milestone (per site, inside the version);
--      saving a date before the previous milestone's, or after the next milestone's already saved date, is refused (before_previous_milestone,
--      after_next_milestone). Entries edit drafts only (conflict otherwise). Approve moves draft -> approved and supersedes the version in
--      force; the UPDATE of status is what PR #950's capture trigger (1440) listens to.
--   3. Master import: mi_apply_run (re-stated from its latest definition, 0155; changes marked 4126) collects the Master columns whose owner
--      is `baseline` (today only column U, the Site Release Date -> milestone MS1, resolved per the site's own workflow) and writes them into
--      one draft version per apply; a row that breaks the milestone order of its site is skipped with its code in the outcome (`baseline`),
--      never the whole apply. Nothing is approved by an import.
--   4. db/sql/app_grants.sql: baseline_versions and baseline_entries keep SELECT (the site page, Site Master and the dashboard read them) and
--      lose INSERT/UPDATE/DELETE/TRUNCATE: writes go through the doors only.
-- No table, column, permission key, role or RLS change. New rules apply to new writes only; existing rows are untouched.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The cores: the rules, no gate (the doors below gate; the Master import apply is its own gate).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bl_version_create_core(p_label text, p_seed boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE vid uuid; vn integer; src uuid; n integer := 0;
BEGIN
  INSERT INTO public.baseline_versions (version, label, status)
  VALUES ((SELECT coalesce(max(bv.version), 0) + 1 FROM public.baseline_versions bv), nullif(btrim(p_label), ''), 'draft')
  RETURNING id, version INTO vid, vn;
  IF p_seed THEN
    -- a re-baseline starts from the plan in force: the entries of the latest approved version are the draft's starting dates
    SELECT bv.id INTO src FROM public.baseline_versions bv WHERE bv.status = 'approved' ORDER BY bv.version DESC LIMIT 1;
    IF src IS NOT NULL THEN
      INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
      SELECT vid, be.site_id, be.region_id, be.milestone_code, be.baseline_date, be.planned_start FROM public.baseline_entries be WHERE be.version_id = src;
      GET DIAGNOSTICS n = ROW_COUNT;
    END IF;
  END IF;
  RETURN jsonb_build_object('id', vid, 'version', vn, 'label', p_label, 'status', 'draft', 'entries', n);
END $$;

CREATE OR REPLACE FUNCTION public.bl_entry_core(p_version uuid, p_site uuid, p_milestone text, p_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.baseline_versions%ROWTYPE; s public.sites%ROWTYPE; st public.stage_definitions%ROWTYPE; prev_d date; next_d date; e public.baseline_entries%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.baseline_versions WHERE id = p_version FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The baseline version does not exist.')); END IF;
  IF v.status <> 'draft' THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a draft version is edited.')); END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
  SELECT * INTO st FROM public.stage_definitions WHERE workflow_id = s.workflow_version_id AND code = p_milestone;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/milestone_code', 'unknown_milestone', 'Not a milestone of the workflow of the site.')));
  END IF;
  IF p_date IS NOT NULL THEN
    -- mapping.csv line 22: a milestone baseline follows the baseline of the previous milestone (per site, inside the version)
    SELECT be.baseline_date INTO prev_d
      FROM public.baseline_entries be JOIN public.stage_definitions sd ON sd.workflow_id = s.workflow_version_id AND sd.code = be.milestone_code
     WHERE be.version_id = p_version AND be.site_id = p_site AND sd.seq < st.seq AND be.baseline_date IS NOT NULL
     ORDER BY sd.seq DESC LIMIT 1;
    IF prev_d IS NOT NULL AND p_date < prev_d THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/baseline_date', 'before_previous_milestone', 'A milestone baseline follows the baseline of the previous milestone.')));
    END IF;
    SELECT be.baseline_date INTO next_d
      FROM public.baseline_entries be JOIN public.stage_definitions sd ON sd.workflow_id = s.workflow_version_id AND sd.code = be.milestone_code
     WHERE be.version_id = p_version AND be.site_id = p_site AND sd.seq > st.seq AND be.baseline_date IS NOT NULL
     ORDER BY sd.seq LIMIT 1;
    IF next_d IS NOT NULL AND p_date > next_d THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/baseline_date', 'after_next_milestone', 'A milestone baseline is not after the baseline of the next milestone.')));
    END IF;
  END IF;
  INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
  VALUES (p_version, p_site, s.region_id, p_milestone, p_date)
  ON CONFLICT (version_id, site_id, milestone_code) DO UPDATE SET baseline_date = EXCLUDED.baseline_date
  RETURNING * INTO e;
  RETURN jsonb_build_object('id', e.id, 'version_id', e.version_id, 'site_id', e.site_id, 'region_id', e.region_id, 'milestone_code', e.milestone_code, 'baseline_date', e.baseline_date);
END $$;

CREATE OR REPLACE FUNCTION public.bl_version_approve_core(p_version uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.baseline_versions%ROWTYPE; ns integer;
BEGIN
  SELECT * INTO v FROM public.baseline_versions WHERE id = p_version FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The baseline version does not exist.')); END IF;
  IF v.status <> 'draft' THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a draft version is approved.')); END IF;
  UPDATE public.baseline_versions SET status = 'superseded' WHERE status = 'approved';
  GET DIAGNOSTICS ns = ROW_COUNT;
  -- the status UPDATE is what the variance capture of PR #950 (migration 1440, triggers on baseline_versions) listens to
  UPDATE public.baseline_versions SET status = 'approved', approved_by = public.app_actor(), approved_at = now() WHERE id = p_version;
  RETURN jsonb_build_object('id', p_version, 'version', v.version, 'status', 'approved', 'superseded_versions', ns);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The doors: module gate, reason, audit. The readers answer the version list and one version with its entries.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.baseline_version_create(p_label text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.wfe_require('baseline', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(char_length(btrim(p_label)), 0) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/label', 'required', 'A name of 1 to 200 characters.')));
  END IF;
  r := public.bl_version_create_core(p_label, true);
  PERFORM public.wfe_audit('baseline_version_create', 'baseline_version', r ->> 'id', NULL, r, p_reason);
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.baseline_entry_save(p_version uuid, p_site uuid, p_milestone text, p_date date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE filt integer[]; reg integer; r jsonb; before_ jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('baseline', 'edit') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering baseline.edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_site;
  IF reg IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
  -- a region-filtered delegation writes only the sites of its regions
  filt := public.app_actor_region_filter('baseline', 'edit');
  IF filt IS NOT NULL AND NOT (reg = ANY (filt)) THEN
    RAISE EXCEPTION 'admin path: the baseline.edit delegation does not cover the region of the site' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT to_jsonb(be) INTO before_ FROM public.baseline_entries be WHERE be.version_id = p_version AND be.site_id = p_site AND be.milestone_code = p_milestone;
  r := public.bl_entry_core(p_version, p_site, p_milestone, p_date);
  PERFORM public.wfe_audit('baseline_entry_save', 'baseline_version', p_version::text, before_, r, p_reason);
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.baseline_version_approve(p_version uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb; before_ jsonb;
BEGIN
  -- a version spans regions: approving needs the delegation for all regions (wfe_require)
  PERFORM public.wfe_require('baseline', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT to_jsonb(bv) INTO before_ FROM public.baseline_versions bv WHERE bv.id = p_version;
  r := public.bl_version_approve_core(p_version);
  PERFORM public.wfe_audit('baseline_version_approve', 'baseline_version', p_version::text, before_, r, p_reason);
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.baseline_versions_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('baseline', 'view') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering baseline.view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
        'id', bv.id, 'version', bv.version, 'label', bv.label, 'status', bv.status, 'created_at', bv.created_at,
        'approved_by', (SELECT u.display_name FROM public.users u WHERE u.id = bv.approved_by), 'approved_at', bv.approved_at,
        'entries', (SELECT count(*) FROM public.baseline_entries be WHERE be.version_id = bv.id),
        'sites', (SELECT count(DISTINCT be.site_id) FROM public.baseline_entries be WHERE be.version_id = bv.id))
      ORDER BY bv.version DESC)
    FROM public.baseline_versions bv), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.baseline_version_json(p_version uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('baseline', 'view') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering baseline.view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT jsonb_build_object(
      'id', bv.id, 'version', bv.version, 'label', bv.label, 'status', bv.status, 'created_at', bv.created_at,
      'approved_by', (SELECT u.display_name FROM public.users u WHERE u.id = bv.approved_by), 'approved_at', bv.approved_at,
      'entries', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
            'site_id', be.site_id, 'site_code', s.site_code, 'region_id', be.region_id,
            'milestone_code', be.milestone_code, 'baseline_date', be.baseline_date, 'planned_start', be.planned_start)
          ORDER BY s.site_code, sd.seq)
        FROM public.baseline_entries be
        JOIN public.sites s ON s.id = be.site_id
        LEFT JOIN public.stage_definitions sd ON sd.workflow_id = s.workflow_version_id AND sd.code = be.milestone_code
        WHERE be.version_id = bv.id), '[]'::jsonb))
  INTO r FROM public.baseline_versions bv WHERE bv.id = p_version;
  IF r IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The baseline version does not exist.')); END IF;
  RETURN r;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Rights. Every function is owned by pmis_definer and closed to PUBLIC; pmis_app executes the five API doors, never the cores.
--    mi_apply_run (below) keeps its owner and grants through CREATE OR REPLACE.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'bl_version_create_core(text,boolean)', 'bl_entry_core(uuid,uuid,text,date)', 'bl_version_approve_core(uuid)',
    'baseline_version_create(text,text)', 'baseline_entry_save(uuid,uuid,text,date,text)', 'baseline_version_approve(uuid,text)',
    'baseline_versions_json()', 'baseline_version_json(uuid)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION baseline_version_create(text,text), baseline_entry_save(uuid,uuid,text,date,text),
      baseline_version_approve(uuid,text), baseline_versions_json(), baseline_version_json(uuid) TO pmis_app;
  END IF;
  -- PR #950 (migration 1440): the variance capture is an INVOKER trigger, so an approval through baseline_version_approve inserts the
  -- snapshot rows as pmis_definer. Grant here when the table already exists (either merge order works); when 4126 lands first, #950
  -- carries the same grant (flagged on its review). The row policy baseline_variance_snapshot_region passes for pmis_definer because
  -- the role is BYPASSRLS (db/sql/002_region_rls.sql).
  -- the doors write the two tables as pmis_definer; app_grants.sql takes the write rights from sham_app and pmis_app, so the door owner
  -- holds its own rights (the INSERT in bl_version_create_core answered permission denied, 403, without this line)
  GRANT SELECT, INSERT, UPDATE ON public.baseline_versions, public.baseline_entries TO pmis_definer;
  IF to_regclass('public.baseline_variance_snapshots') IS NOT NULL THEN
    GRANT SELECT, INSERT ON public.baseline_variance_snapshots TO pmis_definer;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The Master import apply (re-stated from its latest definition, 0155; changes marked 4126): the baseline columns of the file
--    (owner baseline, today only column U) are written into one draft version of the run.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mi_apply_run(p_run uuid, p_version integer, p_mode text, p_reason text, p_stepup boolean, p_historical jsonb, p_registers jsonb,
  p_create_sites boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  actor uuid := public.app_actor(); r public.master_reconciliation_runs%ROWTYPE; prev uuid; tv public.template_versions%ROWTYPE; mpart jsonb; mcols jsonb; v_rows jsonb := '[]'::jsonb;
  row_ record; cells jsonb; pres jsonb; c jsonb; cv jsonb; res jsonb; b jsonb; sent jsonb; v_outcome jsonb; batches jsonb := '[]'::jsonb; gid uuid := gen_random_uuid();
  hw jsonb;   -- 0073: the mark of the batches
  q jsonb; queued int := 0;   -- 0075: a batch sent in the background
  su_until timestamptz;        -- 0075: when the verified step-up of this session ends (from the session row, never from the caller), for the audit rows of the run
  bg uuid := CASE WHEN coalesce(current_setting('pmis.mi_apply_job', true), '') ~ '^[0-9a-f-]{36}$' THEN current_setting('pmis.mi_apply_job', true)::uuid END;   -- 0086: the background run of this apply
  lim int; nsites int; jid uuid;   -- 0086
  hda boolean := false;   -- 0092: the historical load is approved directly (admin override, no L2)
  hrg boolean := false; regs jsonb; rres jsonb; rnotes jsonb := '[]'::jsonb;   -- 0093: the register sheets of the same file
  rap boolean := false; disc jsonb := '[]'::jsonb;   -- 0122: re-apply a file already applied, with direct approval; the batches discarded first
  dacells jsonb := '{}'::jsonb; dacodes text[];      -- 0122: the Design & Acquisition task dates read from the RF & Design sheet of the same file
  hrfn jsonb;                                        -- 0125: the rows of the direct approval noted after the staging
  hnsr jsonb; hnsp jsonb;                            -- 0126: the no-source N/A restored by a dated row of the file, and the rule at the end
  cs boolean := coalesce(p_create_sites, false); ncreate int := 0; cb uuid; csr jsonb; ndetail text;   -- 0155: create the sites of the file first
  bmap jsonb := '{}'::jsonb; bms text; bres jsonb; bvid uuid; bsite text; bents jsonb; bdate jsonb; bsaved int; bskipped jsonb; berr jsonb; bsum jsonb;   -- 4126: the baseline dates of the file (F-3)
BEGIN
  IF NOT public.mi_can_use() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The legacy Master import is for a System Admin or a delegate of templates administer.'));
  END IF;
  SELECT * INTO r FROM public.master_reconciliation_runs WHERE id = p_run FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The import run does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The run changed since you read it. Reload and try again.')); END IF;
  IF r.status = 'applying' AND bg IS NULL THEN   -- 0086
    PERFORM public.wf_err('upload_processing', jsonb_build_object('detail', 'This file is being applied in the background. Wait until it ends.', 'run_id', p_run));
  END IF;
  IF NOT (r.status = 'previewed' OR (r.status = 'applying' AND bg IS NOT NULL AND EXISTS (SELECT 1 FROM public.mi_apply_jobs j WHERE j.id = bg AND j.run_id = p_run AND j.state = 'running'))) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This run was already applied.'));
  END IF;
  IF coalesce(p_mode, '') NOT IN ('submit', 'draft') OR coalesce(char_length(btrim(p_reason)), 0) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', CASE WHEN coalesce(p_mode, '') NOT IN ('submit', 'draft') THEN '/mode' ELSE '/reason' END, 'code', 'required',
        'message', CASE WHEN coalesce(p_mode, '') NOT IN ('submit', 'draft') THEN 'mode is submit or draft.' ELSE 'A reason is required.' END))));
  END IF;
  IF NOT coalesce(p_stepup, false) THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_historical IS NOT NULL THEN
    -- 0073 (Q462): a System Admin (not a delegate), the waiver open, a reason; draft mode has no document check, so it cannot be marked
    IF p_mode <> 'submit' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/mode', 'code', 'invalid', 'message', 'The historical load is for the submit mode.'))));
    END IF;
    PERFORM public.hw_mark_authorize(p_historical ->> 'reason');
    hw := jsonb_build_object('reason', btrim(p_historical ->> 'reason'));
    hda := coalesce(p_historical -> 'approve_directly' = 'true'::jsonb, false);   -- 0092
    hrg := coalesce(p_historical -> 'registers' = 'true'::jsonb, false);          -- 0093
    rap := coalesce(p_historical -> 'reapply' = 'true'::jsonb, false);            -- 0122
    IF rap AND NOT hda THEN   -- 0122: a file already applied is applied again only with the direct approval (the owner decision of 2026-11-17)
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/historical_load/approve_directly',
        'code', 'required', 'message', 'Re-applying a file that was already applied is done with the direct approval of the historical load.'))));
    END IF;
  END IF;
  -- 0093: the register sheets are read by the API from the file stored with this run (never sent by the caller of the endpoint); they come only with the
  -- historical option, and they must be of this file (its SHA-256)
  IF (p_registers IS NOT NULL OR hrg) AND p_historical IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/historical_load/registers', 'code', 'invalid',
      'message', 'The register sheets are loaded with the historical load only.'))));
  END IF;
  IF hrg AND (p_registers IS NULL OR jsonb_typeof(p_registers) <> 'object' OR p_registers ->> 'file_sha256' IS DISTINCT FROM r.file_sha256
              OR jsonb_typeof(coalesce(p_registers -> 'parts', '[]'::jsonb)) <> 'array') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The register sheets were not read from the file of this run. Apply the file again.'));
  END IF;
  regs := CASE WHEN hrg THEN p_registers END;
  IF cs THEN
    -- 0155: the option is for a person who may create a site without a second person (a System Admin, or the holder of both L1 and L2 of the Matrix row
    -- site_creation in a region); checked here, again in the background and on every row
    IF NOT coalesce((public.mcs_offer() ->> 'allowed')::boolean, false) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', public.mcs_offer() ->> 'reason'));
    END IF;
    SELECT count(DISTINCT upper(btrim(x.site_code))) INTO ncreate FROM public.master_reconciliation_rows x
      WHERE x.run_id = p_run AND x.site_id IS NULL AND nullif(btrim(x.site_code), '') IS NOT NULL;
  END IF;
  IF public.app_ctx_stepup() AND bg IS NULL THEN   -- 0075 (0086: in the background, the expiry recorded at the request)
    SELECT us.stepup_at + make_interval(secs => coalesce((SELECT CASE WHEN jsonb_typeof(st.value) = 'number' THEN (st.value #>> '{}')::int END
                                                          FROM public.settings st WHERE st.key = 'stepup_max_age_seconds'), 300))
      INTO su_until FROM public.user_sessions us WHERE us.id = public.log_ctx_uuid('session_id') AND us.user_id = actor AND us.revoked_at IS NULL AND us.stepup_at IS NOT NULL;
  ELSIF bg IS NOT NULL THEN
    SELECT j.stepup_until INTO su_until FROM public.mi_apply_jobs j WHERE j.id = bg;
  END IF;
  SELECT x.id INTO prev FROM public.master_reconciliation_runs x WHERE x.file_sha256 = r.file_sha256 AND x.status = 'applied' AND x.id <> r.id LIMIT 1;
  IF prev IS NOT NULL AND NOT rap THEN   -- 0122: lifted only for a re-apply with direct approval (the historical-load checks above passed)
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This file was already applied (run ' || prev::text || '). A reconciliation run compares again; it never applies the same file twice.',
      'already_applied', true, 'applied_run_id', prev));   -- 0122: the screen offers the re-apply to a System Admin
  END IF;
  -- 0086: a file with more sites than imports.async_rows is applied in the background, every check above passed: the request records the run and answers 202
  -- (status applying); mi_apply_step does the very same apply in a transaction of its own under the same person's signed context (no 30 s request limit)
  IF bg IS NULL THEN
    BEGIN lim := greatest(1, (public.log_setting('imports.async_rows', '50'::jsonb) #>> '{}')::int); EXCEPTION WHEN others THEN lim := 50; END;
    SELECT count(DISTINCT upper(x.site_code)) INTO nsites FROM public.master_reconciliation_rows x WHERE x.run_id = p_run AND x.site_id IS NOT NULL;
    IF nsites + ncreate > lim THEN   -- 0155: the sites to create count too
      INSERT INTO public.mi_apply_jobs (run_id, actor_id, mode, reason, hw_reason, stepup_verified, stepup_until, session_id, auth_method, mfa, request_id, sites_total,
                                        approve_directly, load_registers, registers, reapply, create_sites, create_total)   -- 0092, 0093, 0122, 0155
      VALUES (p_run, actor, p_mode, left(btrim(p_reason), 2000), hw ->> 'reason', true, su_until,
              CASE WHEN public.app_ctx_get('session_id') ~ '^[0-9a-fA-F-]{36}$' THEN public.app_ctx_get('session_id')::uuid END,
              public.app_ctx_get('auth_method'), CASE public.app_ctx_get('mfa') WHEN 'true' THEN true WHEN 'false' THEN false END, left(public.app_ctx_get('request_id'), 64), nsites + ncreate,
              hda, hrg, regs, rap, cs, CASE WHEN cs THEN ncreate END)
      RETURNING id INTO jid;
      UPDATE public.master_reconciliation_runs SET status = 'applying', version = version + 1 WHERE id = p_run;
      PERFORM public.log_audit_write('master_import.apply_queued', 'master_reconciliation_run', p_run::text, jsonb_build_object('status', 'previewed'),
        jsonb_build_object('status', 'applying', 'job_id', jid, 'mode', p_mode, 'sites', nsites + ncreate, 'file_sha256', r.file_sha256, 'historical_load', hw IS NOT NULL,
          'approve_directly', hda, 'registers', hrg, 'reapply', rap, 'create_sites', cs, 'sites_to_create', ncreate), btrim(p_reason));   -- 0092, 0093, 0122, 0155
      PERFORM public.log_system_write('info', 'master-import', 'legacy Master import: apply queued', jsonb_build_object('run_id', p_run, 'job_id', jid, 'mode', p_mode, 'sites', nsites + ncreate,
        'sites_to_create', ncreate), actor, NULL);
      RETURN jsonb_build_object('queued_apply', true, 'job_id', jid, 'mode', p_mode, 'sites', nsites + ncreate, 'batches', '[]'::jsonb, 'queued', 0, 'approve_directly', hda, 'registers', hrg, 'reapply', rap,
        'create_sites', cs, 'sites_to_create', ncreate);   -- 0155
    END IF;
  END IF;
  IF cs THEN
    -- 0155: the sites first. In the request: the New sites batch of the run is staged, every row created (the path of an approved New sites row) and the
    -- batch closed, here; in the background the steps of mi_apply_step did it (in chunks) before this last step. The rows of the created sites are linked
    -- to them, so everything below treats them as any site of the file.
    IF bg IS NULL THEN
      cb := public.mcs_stage(p_run);
      IF cb IS NOT NULL THEN
        PERFORM public.mcs_create_rows(cb, NULL, p_stepup);
        PERFORM public.mcs_finish(cb);
      END IF;
    ELSE
      SELECT j.create_batch_id INTO cb FROM public.mi_apply_jobs j WHERE j.id = bg;
      IF cb IS NOT NULL THEN PERFORM public.mcs_finish(cb); END IF;   -- closed by the step before; nothing changes then
    END IF;
    csr := CASE WHEN cb IS NOT NULL THEN public.mcs_result(cb)
                ELSE jsonb_build_object('batch_id', NULL, 'created', '[]'::jsonb, 'skipped', '[]'::jsonb, 'created_count', 0, 'skipped_count', 0) END;
  END IF;
  IF hw IS NOT NULL THEN
    -- 0085: the historical load accepts the data as it is: every site of the file loses its workflow locks first (audited per site, the reason of the load)
    PERFORM public.swl_open_for_load((SELECT array_agg(DISTINCT x.site_id) FROM public.master_reconciliation_rows x WHERE x.run_id = p_run AND x.site_id IS NOT NULL),
      hw ->> 'reason', 'historical_master_import');
  END IF;
  IF rap THEN
    -- 0122: before anything is staged, the open batches of the earlier historical Master loads (and of this file) are discarded (audited per batch): their
    -- rows are never applied, so nothing is entered or approved twice. In the background this runs in the transaction of the apply itself.
    disc := public.hrp_discard_open(r, hw ->> 'reason');
  END IF;
  IF hda THEN
    -- 0125: the staging of the historical load approved directly is marked for this transaction (hrf_staging): the Matrix entry holder (L1) does not stop a
    -- row, and a value outside a register list is kept as typed; the mark ends with the staging (the sending checks the batch of each row, hrf_override_ok)
    INSERT INTO public.hrf_stage_marks (xid, actor_id, run_id) VALUES (txid_current(), actor, p_run)
      ON CONFLICT (xid) DO UPDATE SET actor_id = EXCLUDED.actor_id, run_id = EXCLUDED.run_id, created_at = now();
  END IF;

  SELECT v.* INTO tv FROM public.template_versions v JOIN public.template_definitions d ON d.id = v.template_def_id WHERE d.template_id = 'TPL-MASTER' AND v.is_current;
  SELECT x INTO mpart FROM jsonb_array_elements(tv.columns) x WHERE x ->> 'kind' = 'master' LIMIT 1;
  mcols := mpart -> 'columns';
  IF hrg THEN
    -- 0122: the Master sheet has no typed column for the Design & Acquisition tasks: its Site Release (V) is a formula over the RF & Design sheet (TSSR
    -- Approved, LLD Approved Date, and for a HUB or Terminal site the MW LOS Survey Date and the Link Budget Date) and the Acquisition sheet. With the register
    -- sheets of the same file, the dates of A2 (TSSR approval), A4 (LLD approval) and A5 (MW LOS and link budget, HUB / Terminal only, the later of the two)
    -- are entered on the site's row like a typed column, so they are staged in the Design & Acquisition batch. Only the non-derived task columns of an active
    -- stream template are used (A3 comes from the Acquisition register and is derived; A1 has no source in the file).
    SELECT coalesce(array_agg(DISTINCT tc ->> 'code'), ARRAY[]::text[]) INTO dacodes
    FROM public.template_definitions td_ JOIN public.template_versions tv_ ON tv_.template_def_id = td_.id AND tv_.is_current, jsonb_array_elements(tv_.columns) tc
    WHERE td_.kind = 'stream' AND td_.is_active AND tc ->> 'kind' = 'task' AND NOT coalesce((tc ->> 'derived')::boolean, false)
      AND tc ->> 'code' IN ('A2:actual_date', 'A4:actual_date', 'A5:actual_date');
    SELECT coalesce(jsonb_object_agg(x.k, x.cl), '{}'::jsonb) INTO dacells FROM (
      SELECT DISTINCT ON (y.k) y.k, y.cl FROM (
        SELECT upper(btrim(e ->> 'site_code')) AS k, (e ->> 'row_no') AS rn,
          (SELECT coalesce(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb) FROM jsonb_each(jsonb_strip_nulls(jsonb_build_object(
             'A2:actual_date', CASE WHEN (e -> 'data' ->> 'tssr_approved') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN e -> 'data' ->> 'tssr_approved' END,
             'A4:actual_date', CASE WHEN (e -> 'data' ->> 'lld_approved_date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN e -> 'data' ->> 'lld_approved_date' END,
             'A5:actual_date', CASE WHEN lower(coalesce(s.site_type, '')) IN ('hub', 'terminal')
                                     AND (e -> 'data' ->> 'mw_los_survey_date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND (e -> 'data' ->> 'link_budget_date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                                    THEN greatest(e -> 'data' ->> 'mw_los_survey_date', e -> 'data' ->> 'link_budget_date') END))) kv
           WHERE kv.key = ANY (dacodes)) AS cl
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(regs -> 'parts') = 'array' THEN regs -> 'parts' ELSE '[]'::jsonb END) p,
             jsonb_array_elements(CASE WHEN jsonb_typeof(p -> 'rows') = 'array' THEN p -> 'rows' ELSE '[]'::jsonb END) e
        LEFT JOIN public.sites s ON upper(s.site_code) = upper(btrim(e ->> 'site_code'))
        WHERE p ->> 'register' = 'rf_design' AND jsonb_typeof(e -> 'data') = 'object' AND nullif(btrim(e ->> 'site_code'), '') IS NOT NULL) y
      WHERE y.cl <> '{}'::jsonb ORDER BY y.k, y.rn) x;
  END IF;
  FOR row_ IN SELECT * FROM public.master_reconciliation_rows x WHERE x.run_id = p_run AND x.site_id IS NOT NULL ORDER BY x.row_no LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.master_reconciliation_rows y WHERE y.run_id = p_run AND upper(y.site_code) = upper(row_.site_code) AND y.row_no < row_.row_no);
    cells := '{}'::jsonb; pres := '[]'::jsonb;
    FOR c IN SELECT x FROM jsonb_array_elements(mcols) x WHERE x ->> 'kind' = 'task' AND NOT coalesce((x ->> 'derived')::boolean, false) LOOP
      cv := row_.cells -> (c ->> 'master_col');
      CONTINUE WHEN cv IS NULL OR cv -> 'v' IS NULL OR jsonb_typeof(cv -> 'v') = 'null';
      IF coalesce((cv ->> 'f')::boolean, false) THEN
        pres := pres || jsonb_build_array(jsonb_build_object('column', c ->> 'header', 'field', c ->> 'code', 'code', 'formula_not_allowed', 'message', 'Cells must hold values, not formulas.'));
      ELSE
        cells := cells || jsonb_build_object(c ->> 'code', cv -> 'v');
      END IF;
    END LOOP;
    IF dacells ? upper(row_.site_code) THEN cells := (dacells -> upper(row_.site_code)) || cells; END IF;   -- 0122
    -- 4126: the baseline columns of the Master (owner baseline; today only U, the Site Release Date, mapping.csv line 22) are not task cells:
    -- collected here and written below into one draft baseline version of the run. Formulas and invalid dates skip the cell, never the apply.
    FOR c IN SELECT x FROM jsonb_array_elements(mcols) x WHERE x ->> 'kind' = 'info' AND x ->> 'owner' = 'baseline' LOOP
      cv := row_.cells -> (c ->> 'master_col');
      CONTINUE WHEN cv IS NULL OR cv -> 'v' IS NULL OR jsonb_typeof(cv -> 'v') = 'null' OR coalesce((cv ->> 'f')::boolean, false);
      CONTINUE WHEN coalesce(cv ->> 'v', '') !~ '^\d{4}-\d{2}-\d{2}$';
      SELECT sd.code INTO bms
        FROM public.master_columns mb
        JOIN public.master_columns mc ON mc.ord = mb.ord + 1
        JOIN public.stage_definitions sd ON sd.master_export_column = mc.letter
        JOIN public.sites s ON s.id = row_.site_id AND s.workflow_version_id = sd.workflow_id
       WHERE mb.letter = (c ->> 'master_col')
       LIMIT 1;
      CONTINUE WHEN bms IS NULL;
      bmap := jsonb_set(bmap, ARRAY[row_.site_id::text, bms], cv -> 'v', true);
    END LOOP;
    CONTINUE WHEN cells = '{}'::jsonb AND pres = '[]'::jsonb;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('row_no', row_.row_no, 'site_code', row_.site_code, 'cells', cells, 'pre_errors', pres));
  END LOOP;
  IF jsonb_array_length(v_rows) = 0 AND bmap = '{}'::jsonb   -- 4126: the baseline dates of the file are something to enter
     AND NOT (hrg AND jsonb_array_length(coalesce(regs -> 'parts', '[]'::jsonb)) > 0)   -- 0093: a file of register sheets only
     AND NOT (cs AND coalesce((csr ->> 'created_count')::int, 0) > 0) THEN   -- 0155: the sites created from the file are a result of their own
    -- 0155: the detail says what to do: the option when sites of the file are not in the workspace, the first reasons when none could be created
    ndetail := 'No typed task column of this file belongs to a site of the workspace: nothing can be entered.';
    IF cs THEN
      ndetail := ndetail || ' No site of the file could be created from the Master: '
        || coalesce((SELECT string_agg('row ' || (x ->> 'row_no') || ' (' || coalesce(x ->> 'site_code', '?') || '): ' || coalesce(x ->> 'reason', x ->> 'code'), '; ' ORDER BY (x ->> 'row_no')::int)
                     FROM (SELECT x FROM jsonb_array_elements(csr -> 'skipped') x LIMIT 5) y(x)), 'the file has no Site ID that is not in the workspace') || '.';
    ELSIF EXISTS (SELECT 1 FROM public.master_reconciliation_rows x WHERE x.run_id = p_run AND x.site_id IS NULL AND nullif(btrim(x.site_code), '') IS NOT NULL) THEN
      ndetail := ndetail || ' ' || (SELECT count(DISTINCT upper(btrim(x.site_code))) FROM public.master_reconciliation_rows x
                                     WHERE x.run_id = p_run AND x.site_id IS NULL AND nullif(btrim(x.site_code), '') IS NOT NULL)::text
        || ' site(s) of the file are not in the workspace: apply with "Create the sites that are not in the workspace from the Master" to create them first.';
    END IF;
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', ndetail, 'create_sites', csr));
  END IF;
  IF hda THEN
    -- 0126: a task marked N/A "historical load: no source" whose row of this file now carries an actual date is restored first (its override reverted,
    -- audited), so the staging below sends the row and approves it directly like any open task
    hnsr := public.hns_restore_dated(v_rows, hw ->> 'reason');
  END IF;
  IF jsonb_array_length(v_rows) > 0 THEN
    res := public.imp_stage_master_core('TPL-MASTER', tv.version, r.file_name, r.file_sha256,
      jsonb_build_array(jsonb_build_object('sheet', mpart ->> 'sheet', 'header_checksum', mpart ->> 'header_checksum', 'rows', v_rows)), p_mode, 'master_import', gid, hw);
  ELSE
    res := jsonb_build_object('group_id', gid, 'batches', '[]'::jsonb, 'skipped', '[]'::jsonb);
  END IF;
  IF hrg THEN
    -- 0093: each register sheet becomes a register batch of the same group (source master_import, the historical mark), after the stream batches, so it is
    -- sent after them; a sheet that cannot be staged is skipped with its reason, never the whole apply
    rres := public.hrg_stage_registers(regs, r, p_mode, gid, hw ->> 'reason');
    res := res || jsonb_build_object('batches', (res -> 'batches') || (rres -> 'batches'), 'skipped', coalesce(res -> 'skipped', '[]'::jsonb) || (rres -> 'skipped'));
    rnotes := rres -> 'notes';
  END IF;
  DELETE FROM public.hrf_stage_marks WHERE xid = txid_current();   -- 0125: the staging ends here
  IF hda THEN
    -- 0092: the batches just staged are marked for direct approval (a System Admin, the step-up, the open waiver, checked again on each batch); every
    -- submitted row of them is then approved at once by the sender, here or in the chunked background send (the mark is read from the batch row there)
    PERFORM public.hda_mark_batches(ARRAY(SELECT (x ->> 'id')::uuid FROM jsonb_array_elements(res -> 'batches') x), hw ->> 'reason');
    hrfn := public.hrf_note_batches(ARRAY(SELECT (x ->> 'id')::uuid FROM jsonb_array_elements(res -> 'batches') x), hw ->> 'reason');   -- 0125: noted and audited
  END IF;
  FOR b IN SELECT x FROM jsonb_array_elements(res -> 'batches') x LOOP
    -- 0075: a batch with more rows than imports.async_rows is sent in the background (the checks of the request run in imp_async_start, the rows in chunks)
    q := public.imp_async_start((b ->> 'id')::uuid, NULL, 'submit', NULL, NULL, NULL, NULL, su_until);
    IF coalesce((q ->> 'queued')::boolean, false) THEN
      queued := queued + 1;
      batches := batches || jsonb_build_array(b || jsonb_build_object('queued', true, 'job_id', q -> 'job' -> 'job_id', 'rows', q -> 'job' -> 'rows_total',
        'submitted', 0, 'saved', 0, 'held', 0, 'failed', 0, 'approved', 0,
        'errors', (SELECT count(*) FROM public.import_batch_rows x WHERE x.batch_id = (b ->> 'id')::uuid AND x.action = 'error'),
        'skipped', (SELECT count(*) FROM public.import_batch_rows x WHERE x.batch_id = (b ->> 'id')::uuid AND x.action = 'unchanged')));   -- 0093
      CONTINUE;
    END IF;
    sent := public.imp_submit_batch((b ->> 'id')::uuid, NULL, p_stepup);
    batches := batches || jsonb_build_array(b || jsonb_build_object('submitted', sent -> 'submitted', 'saved', sent -> 'saved', 'held', jsonb_array_length(coalesce(sent -> 'held', '[]'::jsonb)),
      'failed', jsonb_array_length(coalesce(sent -> 'failed', '[]'::jsonb)),
      'errors', (SELECT count(*) FROM public.import_batch_rows x WHERE x.batch_id = (b ->> 'id')::uuid AND x.action = 'error'),
      'approved', (SELECT count(*) FROM public.import_batch_rows x WHERE x.batch_id = (b ->> 'id')::uuid AND x.action IN ('create', 'update') AND x.decision = 'approved'),   -- 0092, 0093
      'rows', (SELECT x.rows_total FROM public.import_batches x WHERE x.id = (b ->> 'id')::uuid),   -- 0093: the rows of the batch, and the rows that changed nothing
      'skipped', (SELECT count(*) FROM public.import_batch_rows x WHERE x.batch_id = (b ->> 'id')::uuid AND x.action = 'unchanged')));
  END LOOP;
  IF hda AND hrg THEN
    -- 0124: the Acquisition sheet of the same file closes the tasks the Acquisition register is the source of (A3), as Master T reads it (the one selected
    -- candidate's Contract Sign-off Date), approved directly; also when the register refused its row (no Selection Date in the owner's file, Q468)
    FOR b IN SELECT x FROM jsonb_array_elements(res -> 'batches') x WHERE x ->> 'kind' = 'register' AND x ->> 'ref' = 'acquisition' LOOP
      PERFORM public.hms_feed_acquisition((b ->> 'id')::uuid, false, hw ->> 'reason');
    END LOOP;
  END IF;
  IF hda AND queued = 0 THEN
    -- 0126: every batch of the file is sent and A3 is fed: a task with no date in the file is N/A "historical load: no source" where a later task of the
    -- site is approved with a date (hns_mark_site). When a batch is sent in the background, this runs when its last send ends (hns_after_job).
    hnsp := public.hns_apply_sites(ARRAY(SELECT DISTINCT x.site_id FROM public.master_reconciliation_rows x WHERE x.run_id = p_run AND x.site_id IS NOT NULL),
      hw ->> 'reason', false, p_run);
  END IF;
  -- 4126: one draft baseline version per apply that read baseline columns (F-3). A row that breaks the milestone order of its site is
  -- skipped with its code, never the whole apply. Nothing is approved here: the Settings screen approves the draft (baseline_version_approve).
  bsum := NULL;
  IF bmap <> '{}'::jsonb THEN
    bres := public.bl_version_create_core('Master import ' || r.file_name, false);
    bvid := (bres ->> 'id')::uuid;
    bsaved := 0;
    bskipped := '[]'::jsonb;
    FOR bsite, bents IN SELECT e.key, e.value FROM jsonb_each(bmap) e LOOP
      -- 4126: in stage order, so the milestone order rule never depends on the jsonb key order (ORDER BY sd.seq in a subquery)
      FOR bms, bdate IN SELECT q.key, q.value FROM (
        SELECT m.key, m.value FROM jsonb_each(bents) m
        LEFT JOIN public.sites s ON s.id = bsite::uuid
        LEFT JOIN public.stage_definitions sd ON sd.workflow_id = s.workflow_version_id AND sd.code = m.key
        ORDER BY sd.seq NULLS LAST, m.key) q LOOP
        BEGIN
          PERFORM public.bl_entry_core(bvid, bsite::uuid, bms, (bdate #>> '{}')::date);
          bsaved := bsaved + 1;
        EXCEPTION WHEN others THEN
          berr := public.imp_wf_json(SQLERRM);
          IF berr IS NULL THEN RAISE; END IF;
          bskipped := bskipped || jsonb_build_array(jsonb_build_object('site_id', bsite, 'milestone', bms, 'code', berr ->> 'code'));
        END;
      END LOOP;
    END LOOP;
    bsum := jsonb_build_object('version_id', bvid, 'version', (bres ->> 'version')::int, 'saved', bsaved, 'skipped', bskipped);
  END IF;
  v_outcome := jsonb_build_object('group_id', gid, 'mode', p_mode, 'batches', batches, 'skipped', res -> 'skipped', 'queued', queued, 'approve_directly', hda,   -- 0092
    'registers', hrg, 'register_notes', rnotes,   -- 0093
    'reapply', rap, 'discarded', disc)   -- 0122
    || CASE WHEN cs THEN jsonb_build_object('create_sites', csr) ELSE '{}'::jsonb END   -- 0155: the created sites and the refused rows with their reasons
    || CASE WHEN bsum IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('baseline', bsum) END;   -- 4126
  UPDATE public.master_reconciliation_runs SET status = 'applied', applied_by = actor, applied_at = now(), apply_reason = left(btrim(p_reason), 2000), apply_mode = p_mode,
    group_id = gid, outcome = v_outcome, version = version + 1 WHERE id = p_run;
  PERFORM public.log_audit_write('master_import.apply', 'master_reconciliation_run', p_run::text, jsonb_build_object('status', 'previewed'),
    jsonb_build_object('status', 'applied', 'outcome', v_outcome, 'file_sha256', r.file_sha256, 'historical_load', hw IS NOT NULL,
      'approve_directly', hda, 'registers', hrg, 'reapply', rap, 'create_sites', cs), btrim(p_reason));   -- 0092, 0093, 0122, 0155
  PERFORM public.log_system_write('info', 'master-import', 'legacy Master import: applied', jsonb_build_object('run_id', p_run, 'group_id', gid, 'mode', p_mode, 'batches', jsonb_array_length(batches), 'queued', queued), actor, NULL);
  RETURN v_outcome;
END $function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The redefined apply re-asserts its owner and grants (the 0155 convention): they hold whatever the history of the database.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text := 'mi_apply_run(uuid,integer,text,text,boolean,jsonb,jsonb,boolean)';
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
END $$;
