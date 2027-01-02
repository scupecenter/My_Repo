-- Wave 0 CORE-01: existing databases applied 9649 before its sync door
-- owner (sham_definer) was granted EXECUTE on pmo_dictionary_items().
-- Re-assert that one least-privilege grant; fresh installs also receive it
-- inside the corrected 9649 file.
DO $$
BEGIN
  IF to_regprocedure('public.pmo_dictionary_items()') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_dictionary_items() TO sham_definer';
  END IF;
END $$;
