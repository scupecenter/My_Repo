-- Wave 0 CORE-03: 999626 installs one rel_polymorphic_guard trigger per
-- table, but record_links has two registered pairs (from_kind/from_id and
-- to_kind/to_id) and its loop ordered by child_table only, so fresh and
-- upgrade installs could keep different trigger arguments. Both pairs are
-- report-only (999626): the guard returns before enforcement and orphan
-- reporting remains with link_orphans, so drop the ambiguous trigger on
-- both paths instead of keeping a nondeterministic one.
DO $$
BEGIN
  IF to_regclass('public.record_links') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS rel_polymorphic_guard_trg ON public.record_links';
    EXECUTE 'DROP TRIGGER IF EXISTS rel_polymorphic_guard_from_trg ON public.record_links';
    EXECUTE 'DROP TRIGGER IF EXISTS rel_polymorphic_guard_to_trg ON public.record_links';
  END IF;
END $$;
