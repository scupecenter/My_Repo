-- 202612312603_dom27_document_engine_screen (DOM-27): document engine
-- import, export, approval and rollback get a screen. Decision (ADR
-- 0019): /data-hub/master-import stays the single master-data import;
-- the engine master-imports routes are its job-list face over the same
-- door, and engine imports are register-template values-only batches.
-- Every engine route now has a UI caller on Data hub > Document engine
-- (job list actions Submit, Approve, Reject, Roll back, Download, plus
-- upload, preview, diffs, apply, export and mapping/cleanup preview), so
-- no route stays without use and none is removed. The route-fate register
-- records that proof. Settings document_engine.job_actions OFF by
-- default.
-- Mirror: apps/api/prisma/migrations/202612312603_dom27_document_engine_screen/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.document_engine_route_fates (
  route text PRIMARY KEY,
  fate text NOT NULL CHECK (fate IN ('ui','removed')),
  screen text NOT NULL,
  note text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now());

INSERT INTO public.document_engine_route_fates (route, fate, screen, note) VALUES
  ('POST /document-engine/imports','ui','Data hub > Document engine','upload register-template batch from the job panel'),
  ('GET /document-engine/imports/:id','ui','Data hub > Document engine','preview button on the job row'),
  ('POST /document-engine/imports/:id/submit','ui','Data hub > Document engine','Submit button in preview stage'),
  ('POST /document-engine/imports/:id/decisions','ui','Data hub > Document engine','Approve and Reject buttons awaiting approval'),
  ('POST /document-engine/imports/:id/rollback','ui','Data hub > Document engine','Roll back button once applied'),
  ('POST /document-engine/master-imports','ui','Data hub > Document engine','master upload; single master import per ADR 0019'),
  ('GET /document-engine/master-imports/:id','ui','Data hub > Document engine','preview button on the job row'),
  ('GET /document-engine/master-imports/:id/diffs','ui','Data hub > Document engine','diffs button on the job row'),
  ('POST /document-engine/master-imports/:id/apply','ui','Data hub > Document engine','Apply button in preview stage'),
  ('POST /document-engine/exports','ui','Data hub > Document engine','export start form'),
  ('GET /document-engine/exports','ui','Data hub > Document engine','export list in the job panel'),
  ('GET /document-engine/exports/:id/download','ui','Data hub > Document engine','Download button once exported'),
  ('POST /document-engine/mapping-preview','ui','Data hub > Document engine','mapping preview form'),
  ('POST /document-engine/cleanup-preview','ui','Data hub > Document engine','cleanup preview form')
ON CONFLICT (route) DO UPDATE
  SET fate = EXCLUDED.fate, screen = EXCLUDED.screen,
      note = EXCLUDED.note, updated_at = now();

CREATE OR REPLACE FUNCTION public.document_engine_route_fates_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings read of the route-fate proof register.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object(
    'single_master_import', '/data-hub/master-import',
    'routes', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.route)
      FROM public.document_engine_route_fates x), '[]'::jsonb),
    'without_use', (SELECT count(*) FROM public.document_engine_route_fates
                     WHERE fate NOT IN ('ui','removed')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_engine_route_fates'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('document_engine.job_actions','data_hub','object',
   '{"enabled":false,"single_master_import":"/data-hub/master-import"}'::jsonb,
   NULL,'/settings/data-hub/document-engine',
   'Document engine job-list actions Submit Approve Reject Roll back Download; single master import per ADR 0019.',
   '202612312603 DOM-27',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"data-hub/document-engine","label_en":"Document engine job actions","label_ar":"إجراءات مهام محرك المستندات","order":63}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/data-hub/document-engine","en":"Document engine","ar":"محرك المستندات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['document_engine_route_fates_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
