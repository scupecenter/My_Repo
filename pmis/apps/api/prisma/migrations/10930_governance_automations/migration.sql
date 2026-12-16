-- 10930_governance_automations: five governance automations in the one orchestration carrier (#3471).
-- Mirror: db/sql/10930_governance_automations.sql (kept byte-identical).
-- Ahmed approved 2026-12-12: auto-escalation/approval, duplicate merge, data-quality repair,
-- attachment quarantine release and permission renewal. Complete settings, every switch OFF by
-- default; a System Admin only chooses, activates and adds data. The daily automation_flows job
-- drives governance_automation_run(); preview writes nothing. Existing doors stay the one truth:
-- register workflow (reg_open_level/reg_step/reg_apply), contractor merge
-- (admin_merge_contractors, when its carrier is merged), attachment status
-- (attachment_set_status, when its carrier is merged), central notifications (notify_emit).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.governance_automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('approval','duplicate','data_quality','quarantine','permission')),
  target text NOT NULL CHECK (char_length(target) BETWEEN 1 AND 300),
  period_key text NOT NULL CHECK (char_length(period_key) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed','done','skipped','failed')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, target, period_key)
);
ALTER TABLE public.governance_automation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.governance_automation_runs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='governance_automation_runs' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.governance_automation_runs FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;

INSERT INTO public.settings (key, value, description, updated_at) VALUES
 ('automation.governance', '{
   "enabled":false,"notify_admins":true,"max_actions_per_run":100,"version":0,
   "approval":{"enabled":false,"escalate_after_days":3,"auto_approve_after_days":0,"allow_final":false,"registers":[],"max_level":9,"exclude_returned":true,"notify_ball_holder":true,"max_per_run":50},
   "duplicate":{"enabled":false,"min_confidence":100,"party_types":[],"max_per_run":20},
   "data_quality":{"enabled":false,"registers":[],"states":["entry","in_review"],"trim":true,"collapse_spaces":true,"empty_to_null":true,"lower_email":true,"max_per_run":100},
   "quarantine":{"enabled":false,"min_age_hours":24,"profiles":[],"allow_skipped":false,"max_per_run":100},
   "permission":{"enabled":false,"renew_within_days":7,"extend_days":30,"max_renewals":3,"include_assignments":true,"include_delegations":true,"exclude_system_admins":true,"max_per_run":100}
 }'::jsonb,
  'Governance automations: approval, duplicate merge, data-quality repair, quarantine release, permission renewal. All OFF by default; changed only through admin_set_governance_automation_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION governance_automation_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
 SELECT '{
   "enabled":false,"notify_admins":true,"max_actions_per_run":100,"version":0,
   "approval":{"enabled":false,"escalate_after_days":3,"auto_approve_after_days":0,"allow_final":false,"registers":[],"max_level":9,"exclude_returned":true,"notify_ball_holder":true,"max_per_run":50},
   "duplicate":{"enabled":false,"min_confidence":100,"party_types":[],"max_per_run":20},
   "data_quality":{"enabled":false,"registers":[],"states":["entry","in_review"],"trim":true,"collapse_spaces":true,"empty_to_null":true,"lower_email":true,"max_per_run":100},
   "quarantine":{"enabled":false,"min_age_hours":24,"profiles":[],"allow_skipped":false,"max_per_run":100},
   "permission":{"enabled":false,"renew_within_days":7,"extend_days":30,"max_renewals":3,"include_assignments":true,"include_delegations":true,"exclude_system_admins":true,"max_per_run":100}
 }'::jsonb
$$;

CREATE OR REPLACE FUNCTION governance_automation_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 SELECT public.governance_automation_defaults()
   || coalesce((SELECT value FROM public.settings WHERE key='automation.governance'),'{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION governance_automation_validate(p jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text; s jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path','/','code','invalid','message','Governance settings is an object.'))));
  END IF;
  IF p - 'enabled' - 'notify_admins' - 'max_actions_per_run' - 'approval' - 'duplicate' - 'data_quality' - 'quarantine' - 'permission' - 'version' <> '{}'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path','/','code','unknown_key','message','Unknown governance setting.'))));
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','notify_admins'] LOOP
    IF jsonb_typeof(p->k) IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',jsonb_build_array(jsonb_build_object('path','/'||k,'code','invalid','message',k||' is true or false.')))); END IF;
  END LOOP;
  IF coalesce(p->>'max_actions_per_run','') !~ '^[0-9]{1,4}$' OR (p->>'max_actions_per_run')::int NOT BETWEEN 1 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',jsonb_build_array(jsonb_build_object('path','/max_actions_per_run','code','invalid','message','max_actions_per_run is 1..1000.'))));
  END IF;
  FOREACH k IN ARRAY ARRAY['approval','duplicate','data_quality','quarantine','permission'] LOOP
    s := p->k;
    IF jsonb_typeof(s) IS DISTINCT FROM 'object' OR jsonb_typeof(s->'enabled') IS DISTINCT FROM 'boolean'
       OR coalesce(s->>'max_per_run','') !~ '^[0-9]{1,4}$' OR (s->>'max_per_run')::int NOT BETWEEN 1 AND 1000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',jsonb_build_array(jsonb_build_object('path','/'||k,'code','invalid','message',k||' needs enabled and max_per_run 1..1000.'))));
    END IF;
  END LOOP;
  s := p->'approval';
  IF coalesce(s->>'escalate_after_days','') !~ '^[0-9]{1,3}$' OR coalesce(s->>'auto_approve_after_days','') !~ '^[0-9]{1,3}$'
     OR coalesce(s->>'max_level','') !~ '^[1-9]$' OR jsonb_typeof(s->'registers') <> 'array'
     OR jsonb_typeof(s->'allow_final') <> 'boolean' OR jsonb_typeof(s->'exclude_returned') <> 'boolean' OR jsonb_typeof(s->'notify_ball_holder') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',jsonb_build_array(jsonb_build_object('path','/approval','code','invalid','message','Approval thresholds are invalid.'))));
  END IF;
  s := p->'duplicate';
  IF coalesce(s->>'min_confidence','') !~ '^[0-9]{1,3}$' OR (s->>'min_confidence')::int NOT BETWEEN 50 AND 100 OR jsonb_typeof(s->'party_types') <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',jsonb_build_array(jsonb_build_object('path','/duplicate','code','invalid','message','Duplicate confidence is 50..100.'))));
  END IF;
  s := p->'data_quality';
  IF jsonb_typeof(s->'registers') <> 'array' OR jsonb_typeof(s->'states') <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(s->'states') x WHERE x NOT IN ('entry','in_review'))
     OR jsonb_typeof(s->'trim') <> 'boolean' OR jsonb_typeof(s->'collapse_spaces') <> 'boolean'
     OR jsonb_typeof(s->'empty_to_null') <> 'boolean' OR jsonb_typeof(s->'lower_email') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',jsonb_build_array(jsonb_build_object('path','/data_quality','code','invalid','message','Data-quality settings are invalid; approved records are never repaired.'))));
  END IF;
  s := p->'quarantine';
  IF coalesce(s->>'min_age_hours','') !~ '^[0-9]{1,4}$' OR jsonb_typeof(s->'profiles') <> 'array' OR jsonb_typeof(s->'allow_skipped') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',jsonb_build_array(jsonb_build_object('path','/quarantine','code','invalid','message','Quarantine settings are invalid.'))));
  END IF;
  s := p->'permission';
  IF coalesce(s->>'renew_within_days','') !~ '^[0-9]{1,3}$' OR coalesce(s->>'extend_days','') !~ '^[0-9]{1,3}$'
     OR (s->>'extend_days')::int NOT BETWEEN 1 AND 365 OR coalesce(s->>'max_renewals','') !~ '^[0-9]{1,2}$'
     OR jsonb_typeof(s->'include_assignments') <> 'boolean' OR jsonb_typeof(s->'include_delegations') <> 'boolean'
     OR jsonb_typeof(s->'exclude_system_admins') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',jsonb_build_array(jsonb_build_object('path','/permission','code','invalid','message','Permission renewal settings are invalid.'))));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION governance_automation_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN public.governance_automation_cfg() || jsonb_build_object(
    'recent_runs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (
      SELECT kind,target,period_key,status,detail,created_at FROM public.governance_automation_runs ORDER BY created_at DESC LIMIT 50) x),'[]'::jsonb),
    'doors', jsonb_build_object(
      'contractor_merge', to_regprocedure('public.admin_merge_contractors(uuid,uuid,text)') IS NOT NULL,
      'attachment_status', to_regprocedure('public.attachment_set_status(uuid,text,text,text)') IS NOT NULL,
      'attachments_table', to_regclass('public.attachments') IS NOT NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_governance_automation_settings(p_cfg jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail','Only a System Admin manages governance automations.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.governance_automation_validate(p_cfg);
  SELECT value INTO before FROM public.settings WHERE key='automation.governance' FOR UPDATE;
  after := (p_cfg - 'version') || jsonb_build_object('version', coalesce((before->>'version')::int,0)+1);
  INSERT INTO public.settings(key,value,description,updated_at)
  VALUES ('automation.governance',after,'Governance automations. All OFF by default; changed only through admin_set_governance_automation_settings.',now())
  ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=now();
  PERFORM public.log_audit_write('governance_automation_settings_update','setting','automation.governance',before,after,btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION governance_automation_claim(p_kind text,p_target text,p_period text,p_detail jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.governance_automation_runs(kind,target,period_key,detail)
  VALUES(p_kind,p_target,p_period,coalesce(p_detail,'{}'::jsonb)) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION governance_automation_finish(p_kind text,p_target text,p_period text,p_status text,p_detail jsonb)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
 UPDATE public.governance_automation_runs SET status=p_status, detail=detail||coalesce(p_detail,'{}'::jsonb), updated_at=now()
 WHERE kind=p_kind AND target=p_target AND period_key=p_period
$$;

CREATE OR REPLACE FUNCTION governance_automation_notify_admins(p_kind text,p_count int,p_failed int)
RETURNS int LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int := 0; cfg jsonb := public.governance_automation_cfg();
BEGIN
  IF NOT coalesce((cfg->>'notify_admins')::boolean,true) OR (p_count=0 AND p_failed=0) THEN RETURN 0; END IF;
  SELECT coalesce(sum(public.notify_emit(u.ids,'alert_rule',
    CASE WHEN u.locale='ar' THEN 'أتمتة الحوكمة: '||p_kind ELSE 'Governance automation: '||p_kind END,
    CASE WHEN u.locale='ar' THEN 'نُفذ '||p_count||' وفشل '||p_failed||'.' ELSE p_count||' done, '||p_failed||' failed.' END,
    '/admin/settings/alerts/automation-flows',NULL,NULL,'admin.settings','none',NULL)),0)::int INTO n
  FROM (SELECT array_agg(r.user_id) ids,r.locale FROM public.automation_flow_recipients('{"type":"system_admin"}'::jsonb,NULL,NULL) r GROUP BY r.locale) u;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION governance_automation_preview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.governance_automation_cfg(); a jsonb; d jsonb; q jsonb; pm jsonb; out jsonb; qn bigint := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  a := cfg->'approval'; d := cfg->'data_quality'; q := cfg->'quarantine'; pm := cfg->'permission';
  out := jsonb_build_object('dry_run',true,'enabled',(cfg->>'enabled')::boolean,
    'approval',(SELECT count(*) FROM public.register_records r WHERE r.state IN ('in_review','in_approval') AND r.voided_at IS NULL
      AND coalesce(r.level_opened_at,r.submitted_at,r.updated_at) <= now()-make_interval(days=>least((a->>'escalate_after_days')::int,CASE WHEN (a->>'auto_approve_after_days')::int>0 THEN (a->>'auto_approve_after_days')::int ELSE 999 END))
      AND (jsonb_array_length(a->'registers')=0 OR r.register_key IN (SELECT x FROM jsonb_array_elements_text(a->'registers') x))),
    'duplicate',(SELECT count(*) FROM public.external_parties x JOIN public.external_parties y
      ON x.id<y.id AND x.is_active AND y.is_active AND x.type=y.type
      AND lower(regexp_replace(btrim(x.name),'[^[:alnum:]]+',' ','g'))=lower(regexp_replace(btrim(y.name),'[^[:alnum:]]+',' ','g'))),
    'data_quality',(SELECT count(*) FROM public.register_records r WHERE r.state IN (SELECT x FROM jsonb_array_elements_text(d->'states') x)
      AND r.voided_at IS NULL AND (jsonb_array_length(d->'registers')=0 OR r.register_key IN (SELECT x FROM jsonb_array_elements_text(d->'registers') x))),
    'permission',
      (CASE WHEN (pm->>'include_assignments')::boolean THEN (SELECT count(*) FROM public.user_role_assignments x WHERE x.valid_to IS NOT NULL AND x.valid_to>now() AND x.valid_to<=now()+make_interval(days=>(pm->>'renew_within_days')::int)) ELSE 0 END)
      +(CASE WHEN (pm->>'include_delegations')::boolean THEN (SELECT count(*) FROM public.delegations x WHERE NOT x.revoked AND x.valid_to IS NOT NULL AND x.valid_to>now() AND x.valid_to<=now()+make_interval(days=>(pm->>'renew_within_days')::int)) ELSE 0 END),
    'quarantine',0,
    'doors',jsonb_build_object('contractor_merge',to_regprocedure('public.admin_merge_contractors(uuid,uuid,text)') IS NOT NULL,
      'attachment_status',to_regprocedure('public.attachment_set_status(uuid,text,text,text)') IS NOT NULL,
      'attachments_table',to_regclass('public.attachments') IS NOT NULL));
  IF to_regclass('public.attachments') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.attachments WHERE status=''quarantined'' AND (scan_status=''clean'' OR ($1 AND scan_status=''skipped'')) AND created_at <= now()-make_interval(hours=>$2)
      AND (jsonb_array_length($3)=0 OR profile_key IN (SELECT x FROM jsonb_array_elements_text($3) x))'
      INTO qn USING (q->>'allow_skipped')::boolean,(q->>'min_age_hours')::int,q->'profiles';
    out := out || jsonb_build_object('quarantine',qn);
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION governance_automation_run() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb := public.governance_automation_cfg(); s jsonb; r record; n int; done int; failed int;
  total int := 0; budget int; result jsonb := '{}'::jsonb; period text; detail jsonb; before jsonb; after_data jsonb;
  k text; v jsonb; nv text; changed boolean; keep_id uuid; dup_id uuid; conf int; renewals int; is_admin boolean;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job or a System Admin required','governance_automation_run' USING ERRCODE='insufficient_privilege';
  END IF;
  IF NOT coalesce((cfg->>'enabled')::boolean,false) THEN
    RETURN jsonb_build_object('enabled',false,'total',0,'approval',0,'duplicate',0,'data_quality',0,'quarantine',0,'permission',0);
  END IF;
  budget := (cfg->>'max_actions_per_run')::int;

  -- 1. Approval escalation / auto-approval. One level per run; final only when allow_final.
  s := cfg->'approval'; done := 0; failed := 0;
  IF (s->>'enabled')::boolean AND budget > 0 THEN
    FOR r IN
      SELECT * FROM public.register_records x
      WHERE x.state IN ('in_review','in_approval') AND x.voided_at IS NULL
        AND x.current_level <= (s->>'max_level')::int
        AND (jsonb_array_length(s->'registers')=0 OR x.register_key IN (SELECT e FROM jsonb_array_elements_text(s->'registers') e))
        AND (NOT (s->>'exclude_returned')::boolean OR x.return_count=0)
        AND coalesce(x.level_opened_at,x.submitted_at,x.updated_at) <= now()-make_interval(days=>least((s->>'escalate_after_days')::int,
              CASE WHEN (s->>'auto_approve_after_days')::int>0 THEN (s->>'auto_approve_after_days')::int ELSE 999 END))
      ORDER BY coalesce(x.level_opened_at,x.submitted_at,x.updated_at), x.id
      LIMIT least((s->>'max_per_run')::int,budget)
    LOOP
      BEGIN
        IF (s->>'auto_approve_after_days')::int > 0
           AND coalesce(r.level_opened_at,r.submitted_at,r.updated_at) <= now()-make_interval(days=>(s->>'auto_approve_after_days')::int)
           AND NOT EXISTS (SELECT 1 FROM public.register_level_voters vv WHERE vv.record_id=r.id AND vv.level=r.current_level AND vv.round=r.level_round AND vv.voted_at IS NULL)
           AND (r.current_level < public.reg_levels(r.id) OR (s->>'allow_final')::boolean) THEN
          period := 'level:'||r.current_level||':round:'||r.level_round;
          IF public.governance_automation_claim('approval',r.id::text,period,jsonb_build_object('action','auto_approve','register',r.register_key,'level',r.current_level)) THEN
            before := public.reg_snap(r.id);
            IF r.current_level < public.reg_levels(r.id) THEN
              PERFORM public.reg_step(r.id,r.current_level,CASE WHEN r.state='in_review' THEN 'review' ELSE 'approve' END,NULL,'governance automation auto-approval',r.state,
                CASE public.wf_kind(public.reg_levels(r.id),r.current_level+1) WHEN 'review' THEN 'in_review' ELSE 'in_approval' END,false,false);
              PERFORM public.reg_open_level(r.id,r.current_level+1,NULL);
            ELSE
              PERFORM public.reg_step(r.id,r.current_level,'approve',NULL,'governance automation final auto-approval',r.state,'approved',false,false);
              UPDATE public.register_records SET is_current=false WHERE entity_id=r.entity_id AND id<>r.id AND is_current;
              UPDATE public.register_records SET state='approved',current_level=public.reg_levels(r.id),approved_at=now(),approved_by=NULL,
                is_current=true,ball_in_court_user_id=NULL,level_opened_at=NULL WHERE id=r.id;
              PERFORM public.reg_apply(r.id);
            END IF;
            UPDATE public.register_records SET version=version+1,updated_at=now() WHERE id=r.id;
            PERFORM public.reg_audit('governance_auto_approval',r.id,before,public.reg_snap(r.id),'governance automation setting enabled by System Admin');
            PERFORM public.governance_automation_finish('approval',r.id::text,period,'done','{}'::jsonb);
            done := done+1;
          END IF;
        ELSE
          period := 'escalate:'||current_date::text||':level:'||r.current_level;
          IF public.governance_automation_claim('approval',r.id::text,period,jsonb_build_object('action','escalate','register',r.register_key,'level',r.current_level)) THEN
            n := 0;
            IF (s->>'notify_ball_holder')::boolean AND r.ball_in_court_user_id IS NOT NULL THEN
              n := n + public.notify_emit(ARRAY[r.ball_in_court_user_id],'alert_rule','Approval waiting: '||public.reg_label(r.id),
                'This approval has waited beyond the configured threshold.','/registers/'||r.register_key,NULL,r.region_id,
                (SELECT module_key FROM public.register_definitions WHERE register_key=r.register_key),'none',NULL);
            END IF;
            PERFORM public.log_audit_write('governance_approval_escalation','register_record',r.id::text,NULL,
              jsonb_build_object('register',r.register_key,'level',r.current_level,'notified',n),'governance automation setting enabled by System Admin');
            PERFORM public.governance_automation_finish('approval',r.id::text,period,'done',jsonb_build_object('notified',n));
            done := done+1;
          END IF;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        failed := failed+1;
        PERFORM public.governance_automation_finish('approval',r.id::text,coalesce(period,'unknown'),'failed',jsonb_build_object('error',SQLERRM));
      END;
    END LOOP;
  END IF;
  result := result || jsonb_build_object('approval',done,'approval_failed',failed);
  PERFORM public.governance_automation_notify_admins('approval',done,failed);
  total := total+done; budget := greatest(budget-done,0);

  -- 2. Duplicate external-party merge through the one merge door, when merged.
  s := cfg->'duplicate'; done := 0; failed := 0;
  IF (s->>'enabled')::boolean AND budget > 0 THEN
    IF to_regprocedure('public.admin_merge_contractors(uuid,uuid,text)') IS NULL THEN
      result := result || jsonb_build_object('duplicate_skipped','merge door carrier not merged');
    ELSE
      FOR r IN
        SELECT x.id keep_id,y.id dup_id,x.name keep_name,y.name dup_name,
          CASE WHEN lower(btrim(x.name))=lower(btrim(y.name)) THEN 100 ELSE 95 END confidence
        FROM public.external_parties x JOIN public.external_parties y
          ON x.id<y.id AND x.is_active AND y.is_active AND x.type=y.type
          AND lower(regexp_replace(btrim(x.name),'[^[:alnum:]]+',' ','g'))=lower(regexp_replace(btrim(y.name),'[^[:alnum:]]+',' ','g'))
        WHERE (jsonb_array_length(s->'party_types')=0 OR x.type::text IN (SELECT e FROM jsonb_array_elements_text(s->'party_types') e))
        ORDER BY x.name,y.id LIMIT least((s->>'max_per_run')::int,budget)
      LOOP
        period := 'pair:'||r.keep_id::text;
        BEGIN
          IF r.confidence < (s->>'min_confidence')::int THEN CONTINUE; END IF;
          IF public.governance_automation_claim('duplicate',r.dup_id::text,period,jsonb_build_object('keep',r.keep_id,'confidence',r.confidence)) THEN
            EXECUTE 'SELECT public.admin_merge_contractors($1,$2,$3)' USING r.keep_id,r.dup_id,'governance automation duplicate merge, confidence '||r.confidence;
            PERFORM public.log_audit_write('governance_duplicate_merge','external_party',r.dup_id::text,
              jsonb_build_object('name',r.dup_name),jsonb_build_object('merged_into',r.keep_id,'confidence',r.confidence),
              'governance automation setting enabled by System Admin');
            PERFORM public.governance_automation_finish('duplicate',r.dup_id::text,period,'done','{}'::jsonb);
            done := done+1;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          failed := failed+1;
          PERFORM public.governance_automation_finish('duplicate',r.dup_id::text,period,'failed',jsonb_build_object('error',SQLERRM));
        END;
      END LOOP;
    END IF;
  END IF;
  result := result || jsonb_build_object('duplicate',done,'duplicate_failed',failed);
  PERFORM public.governance_automation_notify_admins('duplicate',done,failed);
  total := total+done; budget := greatest(budget-done,0);

  -- 3. Safe data-quality repair on entry/review records only; approved data is never touched.
  s := cfg->'data_quality'; done := 0; failed := 0;
  IF (s->>'enabled')::boolean AND budget > 0 THEN
    FOR r IN
      SELECT * FROM public.register_records x
      WHERE x.state IN (SELECT e FROM jsonb_array_elements_text(s->'states') e) AND x.voided_at IS NULL
        AND (jsonb_array_length(s->'registers')=0 OR x.register_key IN (SELECT e FROM jsonb_array_elements_text(s->'registers') e))
      ORDER BY x.updated_at,x.id LIMIT least((s->>'max_per_run')::int,budget)
    LOOP
      BEGIN
        after_data := coalesce(r.data,'{}'::jsonb); changed := false;
        FOR k,v IN SELECT key,value FROM jsonb_each(after_data) LOOP
          IF jsonb_typeof(v)='string' THEN
            nv := v #>> '{}';
            IF (s->>'trim')::boolean THEN nv := btrim(nv); END IF;
            IF (s->>'collapse_spaces')::boolean THEN nv := regexp_replace(nv,'[[:space:]]+',' ','g'); END IF;
            IF (s->>'lower_email')::boolean AND k ILIKE '%email%' THEN nv := lower(nv); END IF;
            IF (s->>'empty_to_null')::boolean AND nv='' THEN
              after_data := after_data || jsonb_build_object(k,NULL); changed := true;
            ELSIF nv IS DISTINCT FROM (v #>> '{}') THEN
              after_data := after_data || jsonb_build_object(k,nv); changed := true;
            END IF;
          END IF;
        END LOOP;
        IF changed THEN
          period := 'version:'||r.version;
          IF public.governance_automation_claim('data_quality',r.id::text,period,jsonb_build_object('register',r.register_key)) THEN
            UPDATE public.register_records SET data=after_data,version=version+1,updated_at=now()
            WHERE id=r.id AND version=r.version AND state IN ('entry','in_review');
            GET DIAGNOSTICS n = ROW_COUNT;
            IF n=1 THEN
              PERFORM public.reg_audit('governance_data_quality_repair',r.id,jsonb_build_object('data',r.data),jsonb_build_object('data',after_data),
                'governance automation setting enabled by System Admin');
              PERFORM public.governance_automation_finish('data_quality',r.id::text,period,'done','{}'::jsonb);
              done := done+1;
            ELSE
              PERFORM public.governance_automation_finish('data_quality',r.id::text,period,'skipped',jsonb_build_object('reason','record changed'));
            END IF;
          END IF;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        failed := failed+1;
      END;
    END LOOP;
  END IF;
  result := result || jsonb_build_object('data_quality',done,'data_quality_failed',failed);
  PERFORM public.governance_automation_notify_admins('data_quality',done,failed);
  total := total+done; budget := greatest(budget-done,0);

  -- 4. Quarantine release: clean scan only (skipped only if admin explicitly allows), through attachment door.
  s := cfg->'quarantine'; done := 0; failed := 0;
  IF (s->>'enabled')::boolean AND budget > 0 THEN
    IF to_regclass('public.attachments') IS NULL OR to_regprocedure('public.attachment_set_status(uuid,text,text,text)') IS NULL THEN
      result := result || jsonb_build_object('quarantine_skipped','attachment carrier not merged');
    ELSE
      FOR r IN EXECUTE
        'SELECT id,profile_key,scan_status,region_id FROM public.attachments
         WHERE status=''quarantined'' AND (scan_status=''clean'' OR ($1 AND scan_status=''skipped''))
           AND created_at <= now()-make_interval(hours=>$2)
           AND (jsonb_array_length($3)=0 OR profile_key IN (SELECT e FROM jsonb_array_elements_text($3) e))
         ORDER BY created_at,id LIMIT $4'
        USING (s->>'allow_skipped')::boolean,(s->>'min_age_hours')::int,s->'profiles',least((s->>'max_per_run')::int,budget)
      LOOP
        period := 'release';
        BEGIN
          IF public.governance_automation_claim('quarantine',r.id::text,period,jsonb_build_object('profile',r.profile_key,'scan_status',r.scan_status)) THEN
            EXECUTE 'SELECT public.attachment_set_status($1,$2,$3,$4)' USING r.id,'ready',r.scan_status,'governance automation quarantine release';
            PERFORM public.log_audit_write('governance_quarantine_release','attachment',r.id::text,
              jsonb_build_object('status','quarantined','scan_status',r.scan_status),jsonb_build_object('status','ready'),
              'governance automation setting enabled by System Admin');
            PERFORM public.governance_automation_finish('quarantine',r.id::text,period,'done','{}'::jsonb);
            done := done+1;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          failed := failed+1;
          PERFORM public.governance_automation_finish('quarantine',r.id::text,period,'failed',jsonb_build_object('error',SQLERRM));
        END;
      END LOOP;
    END IF;
  END IF;
  result := result || jsonb_build_object('quarantine',done,'quarantine_failed',failed);
  PERFORM public.governance_automation_notify_admins('quarantine',done,failed);
  total := total+done; budget := greatest(budget-done,0);

  -- 5. Permission renewal: role assignments and delegations, bounded renewals, never revoked/expired.
  s := cfg->'permission'; done := 0; failed := 0;
  IF (s->>'enabled')::boolean AND budget > 0 AND (s->>'include_assignments')::boolean THEN
    FOR r IN
      SELECT a.id,a.user_id,a.valid_to,ro.code role_code,
        EXISTS (SELECT 1 FROM public.group_members gm JOIN public.groups g ON g.id=gm.group_id AND g.is_system_admins AND g.is_active WHERE gm.user_id=a.user_id) is_admin
      FROM public.user_role_assignments a JOIN public.roles ro ON ro.id=a.role_id AND ro.is_active
      JOIN public.users u ON u.id=a.user_id AND u.status='active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
      WHERE a.valid_from<=now() AND a.valid_to IS NOT NULL AND a.valid_to>now()
        AND a.valid_to<=now()+make_interval(days=>(s->>'renew_within_days')::int)
      ORDER BY a.valid_to,a.id LIMIT least((s->>'max_per_run')::int,budget)
    LOOP
      BEGIN
        IF (s->>'exclude_system_admins')::boolean AND r.is_admin THEN CONTINUE; END IF;
        SELECT count(*) INTO renewals FROM public.governance_automation_runs g
         WHERE g.kind='permission' AND g.target='assignment:'||r.id::text AND g.status='done';
        IF renewals >= (s->>'max_renewals')::int THEN CONTINUE; END IF;
        period := 'until:'||r.valid_to::text;
        IF public.governance_automation_claim('permission','assignment:'||r.id::text,period,
             jsonb_build_object('user_id',r.user_id,'role',r.role_code,'old_valid_to',r.valid_to)) THEN
          UPDATE public.user_role_assignments SET valid_to=valid_to+make_interval(days=>(s->>'extend_days')::int)
          WHERE id=r.id AND valid_to=r.valid_to;
          GET DIAGNOSTICS n = ROW_COUNT;
          IF n=1 THEN
            PERFORM public.log_audit_write('governance_permission_renewal','user_role_assignment',r.id::text,
              jsonb_build_object('valid_to',r.valid_to),jsonb_build_object('valid_to',r.valid_to+make_interval(days=>(s->>'extend_days')::int)),
              'governance automation setting enabled by System Admin');
            PERFORM public.notify_emit(ARRAY[r.user_id],'alert_rule','Permission renewed','Your role assignment was renewed by governance automation.',
              '/admin/settings/alerts/automation-flows',NULL,NULL,'admin.settings','none',NULL);
            PERFORM public.governance_automation_finish('permission','assignment:'||r.id::text,period,'done','{}'::jsonb);
            done := done+1;
          END IF;
        END IF;
      EXCEPTION WHEN OTHERS THEN failed := failed+1; END;
    END LOOP;
  END IF;
  IF (s->>'enabled')::boolean AND budget-done > 0 AND (s->>'include_delegations')::boolean THEN
    FOR r IN
      SELECT d.id,d.valid_to,d.from_user_id,d.target_user_id
      FROM public.delegations d
      WHERE NOT d.revoked AND d.valid_from<=now() AND d.valid_to IS NOT NULL AND d.valid_to>now()
        AND d.valid_to<=now()+make_interval(days=>(s->>'renew_within_days')::int)
        AND (d.parent_delegation_id IS NULL OR EXISTS (SELECT 1 FROM public.delegations p WHERE p.id=d.parent_delegation_id AND NOT p.revoked
              AND (p.valid_to IS NULL OR p.valid_to>=d.valid_to+make_interval(days=>(s->>'extend_days')::int))))
      ORDER BY d.valid_to,d.id LIMIT least((s->>'max_per_run')::int,budget-done)
    LOOP
      BEGIN
        SELECT count(*) INTO renewals FROM public.governance_automation_runs g
         WHERE g.kind='permission' AND g.target='delegation:'||r.id::text AND g.status='done';
        IF renewals >= (s->>'max_renewals')::int THEN CONTINUE; END IF;
        period := 'until:'||r.valid_to::text;
        IF public.governance_automation_claim('permission','delegation:'||r.id::text,period,
             jsonb_build_object('old_valid_to',r.valid_to,'from_user_id',r.from_user_id,'target_user_id',r.target_user_id)) THEN
          UPDATE public.delegations SET valid_to=valid_to+make_interval(days=>(s->>'extend_days')::int)
          WHERE id=r.id AND valid_to=r.valid_to AND NOT revoked;
          GET DIAGNOSTICS n = ROW_COUNT;
          IF n=1 THEN
            PERFORM public.log_audit_write('governance_permission_renewal','delegation',r.id::text,
              jsonb_build_object('valid_to',r.valid_to),jsonb_build_object('valid_to',r.valid_to+make_interval(days=>(s->>'extend_days')::int)),
              'governance automation setting enabled by System Admin');
            PERFORM public.governance_automation_finish('permission','delegation:'||r.id::text,period,'done','{}'::jsonb);
            done := done+1;
          END IF;
        END IF;
      EXCEPTION WHEN OTHERS THEN failed := failed+1; END;
    END LOOP;
  END IF;
  result := result || jsonb_build_object('permission',done,'permission_failed',failed);
  PERFORM public.governance_automation_notify_admins('permission',done,failed);
  total := total+done;

  result := result || jsonb_build_object('enabled',true,'total',total);
  PERFORM public.log_audit_write('governance_automation_run','setting','automation.governance',NULL,result,
    'governance automation daily run');
  RETURN result;
END $$;

-- Data reset: journal is a log; settings row is configuration and stays.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''governance_automation_runs''' IN def)=0 THEN
    -- 10930 sorts before 4297, so anchor on an earlier log table when the automation log is not listed yet.
    IF position('''automation_flow_fires''' IN def)>0 THEN
      def := replace(def,'''automation_flow_fires''','''automation_flow_fires'', ''governance_automation_runs''');
    ELSIF position('''alert_rule_fires''' IN def)>0 THEN
      def := replace(def,'''alert_rule_fires''','''alert_rule_fires'', ''governance_automation_runs''');
    ELSE RAISE EXCEPTION 'data_reset_plan: log anchor not found'; END IF;
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE public.governance_automation_runs OWNER TO pmis_definer;
REVOKE ALL ON public.governance_automation_runs FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON public.governance_automation_runs TO pmis_definer;
GRANT SELECT,UPDATE ON public.governance_automation_runs TO pmis_reset_owner;
GRANT SELECT ON public.external_parties, public.delegations TO pmis_definer;
GRANT UPDATE (valid_to) ON public.user_role_assignments, public.delegations TO pmis_definer;
GRANT SELECT ON public.register_level_voters TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'governance_automation_defaults()','governance_automation_cfg()','governance_automation_validate(jsonb)',
    'governance_automation_settings_json()','admin_set_governance_automation_settings(jsonb,text)',
    'governance_automation_claim(text,text,text,jsonb)','governance_automation_finish(text,text,text,text,jsonb)',
    'governance_automation_notify_admins(text,integer,integer)','governance_automation_preview()','governance_automation_run()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer',f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN
    GRANT EXECUTE ON FUNCTION governance_automation_settings_json(),admin_set_governance_automation_settings(jsonb,text),
      governance_automation_preview(),governance_automation_run() TO pmis_app;
  END IF;
END $$;
