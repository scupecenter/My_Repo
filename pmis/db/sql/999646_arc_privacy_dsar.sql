-- 999646_arc_privacy_dsar
-- Mirror: db/sql/999646_arc_privacy_dsar.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- ARC-16: personal-data map + data-subject requests (off by default).
CREATE TABLE IF NOT EXISTS public.personal_data_map (
  table_name text NOT NULL, column_name text NOT NULL, subject_link text NOT NULL,
  category text NOT NULL, lawful_basis text NOT NULL DEFAULT '', retention_ref text NOT NULL DEFAULT '',
  on_erase text NOT NULL DEFAULT 'anonymise' CHECK (on_erase IN ('anonymise','keep','delete')),
  PRIMARY KEY (table_name,column_name));
CREATE TABLE IF NOT EXISTS public.data_subject_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_user_id uuid, subject_email text NOT NULL DEFAULT '',
  kind text NOT NULL CHECK (kind IN ('access','erase','correct','restrict')),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','approved','running','done','rejected')),
  due_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
  approver_id uuid, export_path text, export_sha256 text, reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz);
ALTER TABLE public.personal_data_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_data_map FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='personal_data_map' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.personal_data_map FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.personal_data_map FROM PUBLIC;
ALTER TABLE public.data_subject_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.data_subject_requests FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='data_subject_requests' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.data_subject_requests FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.data_subject_requests FROM PUBLIC;

INSERT INTO public.personal_data_map(table_name,column_name,subject_link,category,on_erase) VALUES
 ('users','email','users.id','identity','anonymise'),('users','full_name','users.id','identity','anonymise'),
 ('users','phone','users.id','contact','anonymise'),('contacts','email','contacts.id','contact','anonymise'),
 ('contacts','phone','contacts.id','contact','anonymise'),('sessions','ip_address','sessions.user_id','security','delete'),
 ('attendance','latitude','attendance.user_id','location','delete'),('attendance','longitude','attendance.user_id','location','delete'),
 ('comments','body','comments.author_id','content','keep'),('messages','body','messages.sender_id','content','keep'),
 ('photos','file_path','photos.owner_id','media','delete'),('calls','recording_path','calls.caller_id','media','delete')
ON CONFLICT (table_name,column_name) DO NOTHING;
DO $$ BEGIN
  IF to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings (key,value,description,updated_at) VALUES
  ('privacy.dsar_enabled','false'::jsonb,'Personal-data rights workflow switch. Off by default.',now()),
  ('privacy.dsar_deadline_days','30'::jsonb,'Data-subject request deadline in days.',now())
  ON CONFLICT (key) DO NOTHING;
END $$;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings_registry (key,group_name,kind,default_value,owner_door,screen,description,source,updated_at,scopes,validation,editor,audit_policy,consumers) VALUES
  ('privacy.dsar_enabled','privacy','bool','false'::jsonb,'admin_save_setting','/admin/settings/privacy','Personal-data rights workflow switch','arc 1e registry',now(),ARRAY['global'],'{}'::jsonb,'{"control":"bool","section":"privacy","label_en":"privacy.dsar_enabled","label_ar":"privacy.dsar_enabled"}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"api","route":"/admin/settings/privacy","en":"privacy.dsar_enabled","ar":"privacy.dsar_enabled"}]'::jsonb),
  ('privacy.dsar_deadline_days','privacy','int','30'::jsonb,'admin_save_setting','/admin/settings/privacy','Data-subject request deadline days','arc 1e registry',now(),ARRAY['global'],'{}'::jsonb,'{"control":"number","section":"privacy","label_en":"privacy.dsar_deadline_days","label_ar":"privacy.dsar_deadline_days"}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"api","route":"/admin/settings/privacy","en":"privacy.dsar_deadline_days","ar":"privacy.dsar_deadline_days"}]'::jsonb)
  ON CONFLICT (key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.dsr_create(p_subject uuid,p_email text,p_kind text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.data_subject_requests; days int:=30;
BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    SELECT coalesce((value)::text::int,30) INTO days FROM public.settings WHERE key='privacy.dsar_deadline_days';
  END IF;
  INSERT INTO public.data_subject_requests(subject_user_id,subject_email,kind,reason,due_at)
  VALUES (p_subject,coalesce(p_email,''),p_kind,coalesce(p_reason,''),now()+make_interval(days=>greatest(coalesce(days,30),1)))
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;
CREATE OR REPLACE FUNCTION public.dsr_list_json()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.created_at DESC),'[]'::jsonb),
    'map',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.table_name,m.column_name) FROM public.personal_data_map m),'[]'::jsonb))
  FROM public.data_subject_requests d $$;
CREATE OR REPLACE FUNCTION public.dsr_transition(p_id uuid,p_state text,p_approver uuid,p_export text,p_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.data_subject_requests;
BEGIN
  UPDATE public.data_subject_requests SET state=p_state,
    approver_id=coalesce(p_approver,approver_id),export_path=coalesce(p_export,export_path),
    export_sha256=coalesce(p_sha,export_sha256),
    finished_at=CASE WHEN p_state IN ('done','rejected') THEN now() ELSE finished_at END
  WHERE id=p_id RETURNING * INTO r;
  IF NOT FOUND THEN RAISE EXCEPTION 'data subject request not found' USING ERRCODE='no_data_found'; END IF;
  RETURN to_jsonb(r);
END $$;
DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['dsr_create(uuid,text,text,text)','dsr_list_json()','dsr_transition(uuid,text,uuid,text,text)'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

