-- REL-19 repair (integration batch 2): 999626 installed one
-- rel_polymorphic_guard_trg per child table from an unordered registry scan,
-- so a table with two polymorphic pairs (record_links from_*/to_*) got
-- whichever pair the scan hit first -- fresh and upgrade installs diverged
-- (migrate-both-ways drift). Replace it with one deterministic trigger per
-- registry pair, named by its type column, on every install path.
DO $$
DECLARE p record; installed int := 0;
BEGIN
  IF to_regclass('public.polymorphic_ref_registry') IS NULL THEN RETURN; END IF;
  FOR p IN SELECT * FROM public.polymorphic_ref_registry ORDER BY child_table, type_column, id_column LOOP
    CONTINUE WHEN to_regclass('public.' || p.child_table) IS NULL;
    EXECUTE format('DROP TRIGGER IF EXISTS rel_polymorphic_guard_trg ON public.%I', p.child_table);
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM pg_trigger tr
       WHERE tr.tgrelid = ('public.' || p.child_table)::regclass
         AND NOT tr.tgisinternal
         AND tr.tgname = 'rel_polymorphic_guard_trg_' || p.type_column);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE '
                   'ON public.%I FOR EACH ROW EXECUTE FUNCTION '
                   'public.rel_polymorphic_guard(%L, %L)',
                   'rel_polymorphic_guard_trg_' || p.type_column,
                   p.child_table, p.type_column, p.id_column);
    installed := installed + 1;
  END LOOP;
  RAISE NOTICE 'REL-19 polymorphic guard pair triggers installed: %', installed;
END $$;
