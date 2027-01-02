-- CORE-08 (202701011500): a personal-data erase request is done only when
-- the mapped data is actually erased. State machine open -> approved
-- (second person) -> running -> done; dsr_execute walks personal_data_map
-- and writes a stable pseudonym or NULL, returning counts per table; a
-- failed step leaves the request running with the error recorded. Access
-- requests produce a durable export job whose ZIP the API writes.
SELECT set_config('app.region_ids','*',true);

ALTER TABLE public.data_subject_requests
  ADD COLUMN IF NOT EXISTS requested_by uuid,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS error text,
  ADD COLUMN IF NOT EXISTS result jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Map repair: users.full_name does not exist (display_name does); rows for
-- tables/columns/link columns that do not exist are removed so execute
-- never silently skips a mapped location.
UPDATE public.personal_data_map SET column_name='display_name'
 WHERE table_name='users' AND column_name='full_name'
   AND NOT EXISTS (SELECT 1 FROM public.personal_data_map WHERE table_name='users' AND column_name='display_name');
DELETE FROM public.personal_data_map m
 WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c
                    WHERE c.table_schema='public' AND c.table_name=m.table_name AND c.column_name=m.column_name)
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns c
                    WHERE c.table_schema='public' AND c.table_name=split_part(m.subject_link,'.',1)
                      AND c.column_name=split_part(m.subject_link,'.',2));

CREATE TABLE IF NOT EXISTS public.privacy_export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.data_subject_requests(id),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed')),
  file_path text, sha256 text, error text,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.privacy_export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.privacy_export_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.privacy_export_jobs;
CREATE POLICY rls_seed_write ON public.privacy_export_jobs FOR ALL
  TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
REVOKE ALL ON public.privacy_export_jobs FROM PUBLIC;

UPDATE public.settings_registry SET editor = coalesce(editor,'{}'::jsonb) ||
  jsonb_build_object('label_en','Personal-data requests','label_ar','طلبات البيانات الشخصية','section','privacy')
 WHERE key IN ('privacy.dsar_enabled','privacy.dsar_deadline_days');

CREATE OR REPLACE FUNCTION public.dsr_create(p_subject uuid,p_email text,p_kind text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.data_subject_requests; days int := 30;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'dsr: a signed-in actor is required' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_kind NOT IN ('access','erase','correct','restrict') THEN
    RAISE EXCEPTION 'dsr: kind is access, erase, correct or restrict' USING ERRCODE='check_violation'; END IF;
  IF length(btrim(coalesce(p_reason,''))) < 3 THEN
    RAISE EXCEPTION 'dsr: reason required' USING ERRCODE='check_violation'; END IF;
  IF p_subject IS NULL AND nullif(btrim(coalesce(p_email,'')),'') IS NULL THEN
    RAISE EXCEPTION 'dsr: subject user or email required' USING ERRCODE='check_violation'; END IF;
  SELECT coalesce((value)::text::int,30) INTO days FROM public.settings WHERE key='privacy.dsar_deadline_days';
  INSERT INTO public.data_subject_requests(subject_user_id,subject_email,kind,reason,requested_by,due_at)
  VALUES (p_subject,coalesce(p_email,''),p_kind,btrim(p_reason),public.app_actor(),
          now()+make_interval(days=>greatest(coalesce(days,30),1)))
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.dsr_transition(p_id uuid,p_state text,p_approver uuid,p_export text,p_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.data_subject_requests;
BEGIN
  -- The approver is the caller, never a trusted parameter.
  IF public.app_actor() IS NULL OR p_approver IS DISTINCT FROM public.app_actor() THEN
    RAISE EXCEPTION 'dsr: approver must be the signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.data_subject_requests WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'data subject request not found' USING ERRCODE='no_data_found'; END IF;
  IF p_state='approved' THEN
    IF r.state <> 'open' THEN RAISE EXCEPTION 'dsr: only an open request can be approved (state %)',r.state USING ERRCODE='check_violation'; END IF;
    IF r.requested_by IS NOT NULL AND p_approver = r.requested_by THEN
      RAISE EXCEPTION 'dsr: approver must be a second person' USING ERRCODE='check_violation'; END IF;
    UPDATE public.data_subject_requests SET state='approved',approver_id=p_approver,approved_at=now(),error=NULL
     WHERE id=p_id RETURNING * INTO r;
  ELSIF p_state='rejected' THEN
    IF r.state NOT IN ('open','approved') THEN RAISE EXCEPTION 'dsr: only an open or approved request can be rejected (state %)',r.state USING ERRCODE='check_violation'; END IF;
    IF r.requested_by IS NOT NULL AND p_approver = r.requested_by THEN
      RAISE EXCEPTION 'dsr: approver must be a second person' USING ERRCODE='check_violation'; END IF;
    UPDATE public.data_subject_requests SET state='rejected',approver_id=p_approver,finished_at=now()
     WHERE id=p_id RETURNING * INTO r;
  ELSE
    RAISE EXCEPTION 'dsr: running/done are set only by dsr_execute or the export job' USING ERRCODE='check_violation';
  END IF;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.dsr_subject_id(p_req public.data_subject_requests) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE sid uuid := p_req.subject_user_id;
BEGIN
  IF sid IS NULL AND nullif(btrim(p_req.subject_email),'') IS NOT NULL
     AND to_regclass('public.users') IS NOT NULL THEN
    SELECT id INTO sid FROM public.users WHERE lower(email)=lower(btrim(p_req.subject_email)) LIMIT 1;
  END IF;
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION public.dsr_execute(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.data_subject_requests; m record; sid uuid; pseudo text;
  counts jsonb := '{}'::jsonb; n bigint; link_col text; col_type text; nullable text; stmt text;
BEGIN
  -- ARC-19 caller check: a signed-in actor or a signed job only;
  -- sham_app alone never executes or exports a DSR.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'dsr: a signed-in actor or a signed job is required' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.data_subject_requests WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'data subject request not found' USING ERRCODE='no_data_found'; END IF;
  IF r.state NOT IN ('approved','running') THEN
    RAISE EXCEPTION 'dsr: execute needs an approved request (state %)',r.state USING ERRCODE='check_violation'; END IF;
  UPDATE public.data_subject_requests SET state='running',started_at=coalesce(started_at,now()),error=NULL WHERE id=p_id;
  BEGIN
    sid := public.dsr_subject_id(r);
    pseudo := 'erased-'||substr(md5(coalesce(sid::text,'')||lower(coalesce(r.subject_email,''))),1,16)||'@erased.invalid';
    IF r.kind='erase' THEN
      FOR m IN SELECT * FROM public.personal_data_map ORDER BY table_name,column_name LOOP
        link_col := split_part(m.subject_link,'.',2);
        SELECT data_type,is_nullable INTO col_type,nullable FROM information_schema.columns
         WHERE table_schema='public' AND table_name=m.table_name AND column_name=m.column_name;
        IF col_type IS NULL THEN
          RAISE EXCEPTION 'dsr: mapped column %.% does not exist',m.table_name,m.column_name; END IF;
        IF m.on_erase='keep' THEN
          counts := counts || jsonb_build_object(m.table_name||'.'||m.column_name,jsonb_build_object('kept',true));
          CONTINUE;
        ELSIF m.on_erase='delete' THEN
          stmt := format('DELETE FROM public.%I WHERE %I::text=$1',m.table_name,link_col);
          EXECUTE stmt USING sid::text; GET DIAGNOSTICS n=ROW_COUNT;
        ELSE
          IF col_type IN ('text','character varying','character','citext') THEN
            stmt := format('UPDATE public.%I SET %I=$1 WHERE %I::text=$2 OR (nullif($3,'') IS NOT NULL AND %I::text=$3)',
                           m.table_name,m.column_name,link_col,m.column_name);
            EXECUTE stmt USING (CASE WHEN m.column_name LIKE '%email%' THEN pseudo ELSE 'Anonymised subject' END),
                               sid::text, coalesce(r.subject_email,'');
          ELSIF nullable='YES' THEN
            stmt := format('UPDATE public.%I SET %I=NULL WHERE %I::text=$1',m.table_name,m.column_name,link_col);
            EXECUTE stmt USING sid::text;
          ELSE
            RAISE EXCEPTION 'dsr: cannot anonymise non-nullable %.% (%)',m.table_name,m.column_name,col_type;
          END IF;
          GET DIAGNOSTICS n=ROW_COUNT;
        END IF;
        counts := counts || jsonb_build_object(m.table_name||'.'||m.column_name,jsonb_build_object('rows',n,'action',m.on_erase));
      END LOOP;
    END IF;
    UPDATE public.data_subject_requests
       SET state='done',finished_at=now(),error=NULL,
           result=jsonb_build_object('counts',counts,'pseudonym',pseudo,'kind',r.kind)
     WHERE id=p_id RETURNING * INTO r;
    RETURN to_jsonb(r);
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.data_subject_requests SET state='running',error=left(SQLERRM,500) WHERE id=p_id RETURNING * INTO r;
    RETURN to_jsonb(r);
  END;
END $$;

CREATE OR REPLACE FUNCTION public.dsr_export_begin(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.data_subject_requests; job public.privacy_export_jobs; sid uuid;
  m record; rows_j jsonb; data_j jsonb := '{}'::jsonb; link_col text;
BEGIN
  -- ARC-19 caller check: a signed-in actor or a signed job only;
  -- sham_app alone never executes or exports a DSR.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'dsr: a signed-in actor or a signed job is required' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.data_subject_requests WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'data subject request not found' USING ERRCODE='no_data_found'; END IF;
  IF r.kind <> 'access' THEN RAISE EXCEPTION 'dsr: export job is for access requests' USING ERRCODE='check_violation'; END IF;
  IF r.state NOT IN ('approved','running') THEN
    RAISE EXCEPTION 'dsr: export needs an approved request (state %)',r.state USING ERRCODE='check_violation'; END IF;
  UPDATE public.data_subject_requests SET state='running',started_at=coalesce(started_at,now()),error=NULL WHERE id=p_id;
  INSERT INTO public.privacy_export_jobs(request_id,state,attempts) VALUES (p_id,'running',1)
  RETURNING * INTO job;
  sid := public.dsr_subject_id(r);
  FOR m IN SELECT * FROM public.personal_data_map ORDER BY table_name,column_name LOOP
    link_col := split_part(m.subject_link,'.',2);
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)),''[]''::jsonb) FROM public.%I t WHERE t.%I::text=$1 OR (nullif($2,'') IS NOT NULL AND t.%I::text=$2)',
                   m.table_name,link_col,m.column_name)
      INTO rows_j USING sid::text, coalesce(r.subject_email,'');
    data_j := data_j || jsonb_build_object(m.table_name||'.'||m.column_name,rows_j);
  END LOOP;
  RETURN jsonb_build_object('job_id',job.id,'request',to_jsonb(r),'data',data_j);
END $$;

CREATE OR REPLACE FUNCTION public.dsr_export_complete(p_job uuid,p_path text,p_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE job public.privacy_export_jobs; r public.data_subject_requests;
BEGIN
  -- ARC-19 caller check: a signed-in actor or a signed job only;
  -- sham_app alone never executes or exports a DSR.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'dsr: a signed-in actor or a signed job is required' USING ERRCODE='insufficient_privilege';
  END IF;
  UPDATE public.privacy_export_jobs SET state='done',file_path=p_path,sha256=p_sha,error=NULL,updated_at=now()
   WHERE id=p_job RETURNING * INTO job;
  IF NOT FOUND THEN RAISE EXCEPTION 'export job not found' USING ERRCODE='no_data_found'; END IF;
  UPDATE public.data_subject_requests SET state='done',finished_at=now(),error=NULL,
    export_path=p_path,export_sha256=p_sha,
    result=jsonb_build_object('export_job',job.id,'export_path',p_path,'sha256',p_sha)
   WHERE id=job.request_id RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.dsr_export_fail(p_job uuid,p_error text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE job public.privacy_export_jobs; r public.data_subject_requests;
BEGIN
  -- ARC-19 caller check: a signed-in actor or a signed job only;
  -- sham_app alone never executes or exports a DSR.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'dsr: a signed-in actor or a signed job is required' USING ERRCODE='insufficient_privilege';
  END IF;
  UPDATE public.privacy_export_jobs SET state='failed',error=left(coalesce(p_error,'export failed'),500),updated_at=now()
   WHERE id=p_job RETURNING * INTO job;
  IF NOT FOUND THEN RAISE EXCEPTION 'export job not found' USING ERRCODE='no_data_found'; END IF;
  UPDATE public.data_subject_requests SET state='running',error=left(coalesce(p_error,'export failed'),500)
   WHERE id=job.request_id RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['dsr_create(uuid,text,text,text)','dsr_transition(uuid,text,uuid,text,text)',
    'dsr_subject_id(public.data_subject_requests)',
    'dsr_execute(uuid)','dsr_export_begin(uuid)',
    'dsr_export_complete(uuid,text,text)','dsr_export_fail(uuid,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer',f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I',f,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
