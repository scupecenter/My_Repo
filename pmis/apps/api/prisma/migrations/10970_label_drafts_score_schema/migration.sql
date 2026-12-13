-- 10970_label_drafts_score_schema (2026-12-12): Arabic label draft queue + score schema generation.
-- Mirror: db/sql/10970_label_drafts_score_schema.sql (kept byte-identical).
-- WHAT. (M5) label_drafts queues Arabic translations for catalogue labels missing Arabic: draft, review
-- (approve writes label_catalogue.ar, reject keeps the queue row), list missing + pending. (M8)
-- score_schema_propose generates a proposed profile schema and factor suggestions from score_history
-- (coverage, mapped spread, suggested weight/good/bad per factor) without saving it; an admin saves it
-- through score_profile_save. Settings label_engine.drafts and scoring_engine.schema_generation: enabled
-- off by default, notify off with empty central channels, bilingual labels, min_history for proposals.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('label_engine.drafts', '{"enabled":false,"auto_queue_missing_arabic":false,"notify_on_draft":false,"channels":[],"label_en":"Arabic label drafts","label_ar":"مسودات التسميات العربية"}'::jsonb, '10970: Arabic label draft queue, off by default.', now()),
  ('scoring_engine.schema_generation', '{"enabled":false,"min_history":20,"notify_on_proposal":false,"channels":[],"label_en":"Score schema generation","label_ar":"توليد مخطط النقاط"}'::jsonb, '10970: score schema generation, off by default.', now())
ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.label_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label_key text NOT NULL CHECK (label_key ~ '^[a-z][a-zA-Z0-9_.-]{1,159}$'),
  draft_ar text NOT NULL CHECK (char_length(btrim(draft_ar)) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','rejected')),
  source text NOT NULL DEFAULT 'manual' CHECK (char_length(source) BETWEEN 1 AND 60),
  created_by uuid, reviewed_by uuid, review_reason text,
  created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS label_drafts_pending_idx ON public.label_drafts (label_key) WHERE status='draft';
ALTER TABLE public.label_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.label_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.label_drafts FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.label_drafts FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE OR REPLACE FUNCTION public.label_drafts_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled":false,"auto_queue_missing_arabic":false,"notify_on_draft":false,"channels":[]}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key='label_engine.drafts'), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.label_draft_queue(p_limit int DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.engine_require_actor();
  RETURN jsonb_build_object('settings', public.label_drafts_cfg(),
    'missing_arabic', (SELECT count(*) FROM public.label_catalogue WHERE enabled AND btrim(ar)=''),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('key',l.key,'namespace',l.namespace,'en',l.en,
        'draft_id',d.id,'draft_ar',d.draft_ar,'draft_status',d.status) ORDER BY l.key)
      FROM (SELECT * FROM public.label_catalogue WHERE enabled AND btrim(ar)='' ORDER BY key
            LIMIT least(greatest(coalesce(p_limit,100),1),500)) l
      LEFT JOIN public.label_drafts d ON d.label_key=l.key AND d.status='draft'), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION public.label_draft_save(p_key text, p_draft_ar text, p_source text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_admin(p_reason); cfg jsonb := public.label_drafts_cfg(); row public.label_drafts%ROWTYPE;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail','Arabic label drafts are off in Settings (label_engine.drafts).'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.label_catalogue WHERE key=p_key) THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.label_drafts (label_key, draft_ar, source, created_by)
  VALUES (p_key, btrim(p_draft_ar), coalesce(nullif(btrim(coalesce(p_source,'')),'') ,'manual'), actor)
  ON CONFLICT (label_key) WHERE status='draft' DO UPDATE SET draft_ar=EXCLUDED.draft_ar, source=EXCLUDED.source, created_by=actor
  RETURNING * INTO row;
  PERFORM public.log_audit_write('label_draft_save','label',p_key,NULL,jsonb_build_object('draft_id',row.id),btrim(p_reason),NULL,NULL);
  RETURN jsonb_build_object('id',row.id,'key',row.label_key,'draft_ar',row.draft_ar,'status',row.status,'settings',cfg,
    'notification', jsonb_build_object('event','label_draft','enabled',(cfg ->> 'notify_on_draft')::boolean,'channels',cfg -> 'channels'));
END $$;
CREATE OR REPLACE FUNCTION public.label_draft_review(p_id uuid, p_approve boolean, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_admin(p_reason); row public.label_drafts%ROWTYPE;
BEGIN
  UPDATE public.label_drafts SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    reviewed_by=actor, review_reason=btrim(p_reason), reviewed_at=now()
  WHERE id=p_id AND status='draft' RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_approve THEN
    UPDATE public.label_catalogue SET ar=row.draft_ar, version=version+1, updated_by=actor, updated_at=now() WHERE key=row.label_key;
  END IF;
  PERFORM public.log_audit_write('label_draft_review','label',row.label_key,NULL,
    jsonb_build_object('draft_id',row.id,'status',row.status),btrim(p_reason),NULL,NULL);
  RETURN jsonb_build_object('id',row.id,'key',row.label_key,'status',row.status);
END $$;
CREATE OR REPLACE FUNCTION public.score_schema_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled":false,"min_history":20,"notify_on_proposal":false,"channels":[]}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key='scoring_engine.schema_generation'), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.score_schema_propose(p_profile_key text, p_subject_type text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.score_schema_cfg(); n int; prof public.score_profiles%ROWTYPE;
BEGIN
  PERFORM public.engine_require_actor();
  SELECT * INTO prof FROM public.score_profiles WHERE key=p_profile_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT count(*) INTO n FROM public.score_history
   WHERE profile_key=p_profile_key AND (p_subject_type IS NULL OR subject_type=p_subject_type);
  IF NOT (cfg ->> 'enabled')::boolean OR n < greatest(1,(cfg ->> 'min_history')::int) THEN
    RETURN jsonb_build_object('profile_key',p_profile_key,'settings',cfg,'history',n,'proposal',NULL,
      'detail','Schema generation is off in Settings or history is below min_history.');
  END IF;
  RETURN jsonb_build_object('profile_key',p_profile_key,'settings',cfg,'history',n,
    'notification', jsonb_build_object('event','score_schema_proposal','enabled',(cfg ->> 'notify_on_proposal')::boolean,'channels',cfg -> 'channels'),
    'proposal', jsonb_build_object('key',prof.key,'label_en',prof.label_en,'label_ar',prof.label_ar,'module',prof.module,'bands',prof.bands,
      'factors', coalesce((SELECT jsonb_agg(jsonb_build_object('code',f.code,'label_en',f.label_en,'label_ar',f.label_ar,
          'measure_key',f.measure_key,'weight',f.weight,'good',f.good,'bad',f.bad,'min_sample',f.min_sample,
          'observed',coalesce(o.observed,0),'avg_mapped',o.avg_mapped,
          'suggested_weight', CASE WHEN coalesce(o.observed,0)=0 THEN f.weight
            ELSE round(f.weight * (0.5 + coalesce(o.avg_mapped,50)/100),2) END) ORDER BY f.code)
        FROM public.score_factors f
        LEFT JOIN (SELECT x ->> 'code' AS code, count(*) FILTER (WHERE x ->> 'mapped' IS NOT NULL) AS observed,
                          round(avg((x ->> 'mapped')::numeric),2) AS avg_mapped
                   FROM public.score_history h, jsonb_array_elements(h.factors) x
                   WHERE h.profile_key=p_profile_key AND (p_subject_type IS NULL OR h.subject_type=p_subject_type)
                   GROUP BY x ->> 'code') o ON o.code=f.code
        WHERE f.profile_key=p_profile_key AND f.enabled), '[]'::jsonb)));
END $$;
GRANT SELECT, INSERT, UPDATE ON public.label_drafts TO pmis_definer;
GRANT SELECT, DELETE ON public.label_drafts TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['label_drafts_cfg()','label_draft_queue(int)','label_draft_save(text,text,text,text)','label_draft_review(uuid,boolean,text)','score_schema_cfg()','score_schema_propose(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.label_drafts_cfg(), public.label_draft_queue(int), public.label_draft_save(text,text,text,text), public.label_draft_review(uuid,boolean,text), public.score_schema_cfg(), public.score_schema_propose(text,text) TO pmis_app';
    EXECUTE 'GRANT SELECT ON public.label_drafts TO pmis_app';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.label_drafts FROM sham_app, pmis_app';
  END IF;
END $$;

-- Data reset: the draft queue is operational, deleted with the sites part (plan patched in place).
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''label_drafts''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sites delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''label_drafts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''label_drafts''' IN def) = 0 AND position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''label_drafts'', ' || marker);
    END IF;
  END LOOP;
END $$;
