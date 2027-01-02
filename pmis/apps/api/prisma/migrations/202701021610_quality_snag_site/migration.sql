-- 202701021610_quality_snag_site: a Quality inspection can only point at a snag of its own site (F5, relations map).
-- Mirror: db/sql/882_quality_snag_site.sql (kept identical to prisma/migrations/202701021610_quality_snag_site/migration.sql).
--
--   quality_inspections.snag_id has a foreign key (0182, NOT VALID: every new or changed row is checked for existence) but nothing checked the SITE: an inspection of
--   site A could name a snag of site B. This adds one row trigger that refuses that, on an INSERT or when snag_id or site_id changes, so old rows are never touched
--   and an unrelated update is never blocked by old data. quality_snag_site_report() counts the rows that already disagree (read only), and the migration prints
--   the count as a NOTICE. Additive: no new table, no grant, no permission change, nothing deleted or edited.

CREATE OR REPLACE FUNCTION quality_snag_site_report() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(*) FROM public.quality_inspections q JOIN public.snags s ON s.id = q.snag_id WHERE q.site_id IS DISTINCT FROM s.site_id;
$$;

CREATE OR REPLACE FUNCTION quality_snag_site_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sid uuid;
BEGIN
  IF NEW.snag_id IS NULL THEN RETURN NEW; END IF;
  SELECT s.site_id INTO sid FROM public.snags s WHERE s.id = NEW.snag_id;
  IF FOUND AND sid IS DISTINCT FROM NEW.site_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/snag_id', 'snag_other_site', 'The snag belongs to another site than this inspection.')));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_quality_snag_site ON quality_inspections;
CREATE TRIGGER b_quality_snag_site BEFORE INSERT OR UPDATE OF snag_id, site_id ON quality_inspections
  FOR EACH ROW EXECUTE FUNCTION quality_snag_site_guard();

DO $$
DECLARE f text; n bigint;
BEGIN
  FOREACH f IN ARRAY ARRAY['quality_snag_site_report()', 'quality_snag_site_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  n := public.quality_snag_site_report();
  IF n > 0 THEN RAISE NOTICE 'quality_snag_site: % inspection(s) already name a snag of another site; they are left as they are (only new or changed rows are checked)', n; END IF;
END $$;
