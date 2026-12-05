-- 4174_ah71_link_orphan_check (contract 0.15.4174): the orphan check of the enforce decision (G-B03 of the registers best-practice review, 2026-12-05 §2.7).
-- Mirror: db/sql/4174_ah71_link_orphan_check.sql (kept identical).
--
-- 4163 (AH-71(a), #3104) flips enforce = true for the 38 register links the generic rule (0409/0410, trigger b_register_links) already lives by. The
-- review's companion to the flip is an orphan check that answers: how many existing rows would the enforced rule refuse on their next edit?
-- register_link_orphans() (0409) counts only a value with no current record of the target at all; the enforced rule refuses more: a value that is not a
-- record id, a target not in the declared state, of another record type, failing the 0410 data filters, or of another site for a same_site link.
-- register_link_enforce_orphans() counts exactly what b_register_links would refuse, per enforced link (k.enforce, so the report always follows the
-- switch). Read only: nothing is refused, updated or deleted. The per-caller visibility of the trigger (app_region_read / wf_actor_regions) is left out
-- on purpose: this is an operator report across regions, like register_link_orphans() (operator and ops use only: no grant to the app role).
-- Additive; no table, no trigger, no grant beyond the function's own, nothing deleted.
CREATE OR REPLACE FUNCTION register_link_enforce_orphans() RETURNS TABLE (register_key text, field_code text, target_register text, rows_with_value bigint, refused_rows bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT k.register_key, k.field_code, k.target_register,
         count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> ''),
         count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> '' AND (
                            (r.data ->> k.field_code) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                            OR NOT EXISTS (SELECT 1 FROM public.register_records t
                                            WHERE t.register_key = k.target_register AND t.entity_id::text = r.data ->> k.field_code AND t.is_current
                                              AND t.state = k.target_state
                                              AND (k.target_record_type IS NULL OR t.record_type = k.target_record_type)
                                              AND public.register_link_filter_ok(t.data, k.data_in, k.data_not_like))
                            OR (k.same_site AND r.site_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records t
                                            WHERE t.register_key = k.target_register AND t.entity_id::text = r.data ->> k.field_code AND t.is_current
                                              AND t.state = k.target_state
                                              AND (k.target_record_type IS NULL OR t.record_type = k.target_record_type)
                                              AND public.register_link_filter_ok(t.data, k.data_in, k.data_not_like)
                                              AND t.site_id IS DISTINCT FROM r.site_id))))
    FROM public.register_links k
    LEFT JOIN public.register_records r ON r.register_key = k.register_key AND r.is_current AND r.state <> 'voided'
   WHERE k.is_active AND k.enforce
   GROUP BY k.register_key, k.field_code, k.target_register, k.sort_order ORDER BY k.sort_order, k.field_code
$$;

ALTER FUNCTION register_link_enforce_orphans() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION register_link_enforce_orphans() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION register_link_enforce_orphans() TO pmis_definer;
