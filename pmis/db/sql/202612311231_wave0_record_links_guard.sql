-- Wave 0 CORE-03: 999626 installs one rel_polymorphic_guard trigger per
-- table, but record_links has two registered pairs (from_kind/from_id and
-- to_kind/to_id) and its loop ordered by child_table only, so fresh and
-- upgrade installs could keep different trigger arguments. Replace the
-- ambiguous trigger with one explicit trigger per pair on both paths.
DO $$
BEGIN
  IF to_regclass('public.record_links') IS NOT NULL
     AND to_regprocedure('public.rel_polymorphic_guard()') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS rel_polymorphic_guard_trg ON public.record_links';
    EXECUTE 'DROP TRIGGER IF EXISTS rel_polymorphic_guard_from_trg ON public.record_links';
    EXECUTE 'DROP TRIGGER IF EXISTS rel_polymorphic_guard_to_trg ON public.record_links';
    EXECUTE 'CREATE TRIGGER rel_polymorphic_guard_from_trg BEFORE INSERT OR UPDATE ON public.record_links FOR EACH ROW EXECUTE FUNCTION public.rel_polymorphic_guard(''from_kind'', ''from_id'')';
    EXECUTE 'CREATE TRIGGER rel_polymorphic_guard_to_trg BEFORE INSERT OR UPDATE ON public.record_links FOR EACH ROW EXECUTE FUNCTION public.rel_polymorphic_guard(''to_kind'', ''to_id'')';
  END IF;
END $$;
