-- 9678_pmo_benefit_reviews_due: PMO bundle J-2, portfolio acceptance fix (the benefit tick seam).
-- Mirror: db/sql/9678_pmo_benefit_reviews_due.sql (kept byte-identical to
-- prisma/migrations/9678_pmo_benefit_reviews_due/migration.sql).
--
-- WHAT THIS ADDS. Migration 9673's benefit_review_due tick reads the seam
-- pmo_benefit_reviews_due(date) and journals 'benefit_source_not_merged' while it is absent.
-- The benefits register carrier (#3864, migrations 9628/9925/9929) owns the register but does
-- not provide that seam, so the tick would skip forever after every carrier merges. This
-- migration provides the seam over the one register store (register_records,
-- register_key = 'benefits_realization'): current, non-voided benefits whose
-- next_review_date has come, with the business owner (and the owner after closure, when set)
-- as the reviewers the tick notifies. It is installed only when absent: if the register
-- carrier later provides its own pmo_benefit_reviews_due(date), that definition is kept and
-- this migration changes nothing. No table, no setting, no channel activation.
-- RESET. None: a read function only.

SELECT set_config('app.region_ids', '*', true);

DO $seam$
BEGIN
  IF to_regprocedure('public.pmo_benefit_reviews_due(date)') IS NULL THEN
    EXECUTE $fn$
      CREATE FUNCTION public.pmo_benefit_reviews_due(p_as_of date) RETURNS jsonb
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $body$
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'benefit_id', x.entity_id::text,
                 'benefit_code', x.data ->> 'benefit_code',
                 'review_date', x.data ->> 'next_review_date',
                 'reviewer_ids', (
                   SELECT coalesce(jsonb_agg(DISTINCT v), '[]'::jsonb)
                   FROM unnest(ARRAY[x.data ->> 'business_owner',
                                     x.data ->> 'owner_after_closure']) AS v
                   WHERE v ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'))
               ORDER BY x.data ->> 'next_review_date', x.entity_id::text), '[]'::jsonb)
        FROM public.register_records x
        WHERE x.register_key = 'benefits_realization'
          AND x.is_current AND x.state <> 'voided'
          AND (x.data ->> 'next_review_date') ~ '^\d{4}-\d{2}-\d{2}$'
          AND (x.data ->> 'next_review_date')::date <= p_as_of
      $body$
    $fn$;
  END IF;
END $seam$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_benefit_reviews_due(date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_benefit_seam_applied', 'workflow', NULL,
        jsonb_build_object('seam', 'pmo_benefit_reviews_due(date)',
          'source', 'register_records:benefits_realization',
          'tick', 'benefit_review_due'),
        'PMO path: the benefit-review due seam over the benefits register, so the benefit tick runs instead of skipping forever (migration 9678).');
