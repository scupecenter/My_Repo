-- 11030: Legal hold completeness (isolated-test fix). Additive.
-- Mirror: db/sql/11030_legal_hold_purge_guard.sql (kept byte-identical).
--
-- A hold now also blocks deletion itself, not only withdrawal/move: BEFORE DELETE guards on
-- document_files and library_generated_docs refuse with wf:legal_hold while a hold covers the
-- file or its site, so purge, recycle-bin emptying and duplicate-merge deletion cannot remove
-- held records through any code path. legal_hold_any_active() is the one door purge/reset
-- flows call to refuse while any hold is active. Matter and custodian columns complete the
-- hold record (nullable, existing holds keep working). Holds are never deleted.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.legal_holds ADD COLUMN IF NOT EXISTS matter text NOT NULL DEFAULT '' CHECK (char_length(matter) <= 200);
ALTER TABLE public.legal_holds ADD COLUMN IF NOT EXISTS custodian text NOT NULL DEFAULT '' CHECK (char_length(custodian) <= 200);
COMMENT ON COLUMN public.legal_holds.matter IS 'Legal matter the hold belongs to (11030).';
COMMENT ON COLUMN public.legal_holds.custodian IS 'Custodian responsible for the held records (11030).';

CREATE OR REPLACE FUNCTION public.legal_hold_any_active() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.legal_holds WHERE released_at IS NULL)
$$;

CREATE OR REPLACE FUNCTION public.doc_legal_hold_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.doc_legal_hold_on_file(OLD.id, OLD.slot_id) IS NOT NULL THEN
    PERFORM public.wf_err('legal_hold', jsonb_build_object('detail', 'This file is under a legal hold: it cannot be deleted or purged until the hold is released.'));
  END IF;
  RETURN OLD;
END $$;

CREATE OR REPLACE FUNCTION public.lib_legal_hold_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.site_id IS NOT NULL AND public.doc_legal_hold_on_site(OLD.site_id) IS NOT NULL THEN
    PERFORM public.wf_err('legal_hold', jsonb_build_object('detail', 'This site is under a legal hold: its documents cannot be deleted or purged until the hold is released.'));
  END IF;
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS document_files_legal_hold_delete ON public.document_files;
CREATE TRIGGER document_files_legal_hold_delete BEFORE DELETE ON public.document_files
  FOR EACH ROW EXECUTE FUNCTION public.doc_legal_hold_delete_guard();

DO $$ BEGIN
  IF to_regclass('public.library_generated_docs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS library_generated_docs_legal_hold_delete ON public.library_generated_docs;
    CREATE TRIGGER library_generated_docs_legal_hold_delete BEFORE DELETE ON public.library_generated_docs
      FOR EACH ROW EXECUTE FUNCTION public.lib_legal_hold_delete_guard();
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['legal_hold_any_active()', 'doc_legal_hold_delete_guard()', 'lib_legal_hold_delete_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.legal_hold_any_active() TO pmis_app;
  END IF;
END $$;
