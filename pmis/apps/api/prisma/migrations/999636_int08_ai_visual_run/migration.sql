-- 999636 INT-08: queued photo inspections enqueue durable job ai_visual_run; job row door.
CREATE OR REPLACE FUNCTION public.ai_visual_enqueue_run() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  BEGIN
    IF NEW.status='requested' AND NEW.document_file_id IS NOT NULL THEN
      PERFORM public.durable_job_enqueue('default','ai_visual_run',
        jsonb_build_object('inspection_id', NEW.id), 'ai_visual_run:' || NEW.id::text, NULL, 0, 3);
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL; END;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='ai_visual_inspections' AND c.relkind IN ('r','p'))
     AND EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='durable_jobs' AND c.relkind IN ('r','p')) THEN
    DROP TRIGGER IF EXISTS ai_visual_enqueue_run_trg ON public.ai_visual_inspections;
    CREATE TRIGGER ai_visual_enqueue_run_trg AFTER INSERT ON public.ai_visual_inspections
      FOR EACH ROW EXECUTE FUNCTION public.ai_visual_enqueue_run();
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.ai_visual_job_row(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT to_jsonb(r) || jsonb_build_object(
      'storage_key', f.storage_key, 'mime_type', f.mime_type, 'photo_name', f.original_name)
    FROM public.ai_visual_inspections r
    LEFT JOIN public.document_files f ON f.id = r.document_file_id WHERE r.id = p_id);
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_visual_enqueue_run()','ai_visual_job_row(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
