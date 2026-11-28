-- 1624_link_suggest: suggested links on save (L2). Read only, additive: one function, no table, no grant of a role changes.
-- Mirror: db/sql/1624_link_suggest.sql (kept identical to prisma/migrations/1624_link_suggest/migration.sql).
--
-- register_link_suggest(register, field, site, hint): the closest records to propose for a link field that is still empty. The candidates are the ones the picker
-- offers (register_link_options, 0409: the caller's register view, the region rule, the declared state, type and same-site rule), so a suggestion is never
-- something the caller could not pick by hand. Ranking, as the duplicate matching of the registers does (exact text first): 1 = the label equals the hint (a
-- number typed in the record), 2 = the label contains the hint, 3 = same site as the record, 4 = the rest, newest first. At most 3 are returned, each with the reason.
-- SECURITY INVOKER: row-level security applies as for the lists. Nothing is saved: the person confirms with one click.
CREATE OR REPLACE FUNCTION register_link_suggest(p_register text, p_field text, p_site uuid DEFAULT NULL, p_hint text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(z.j ORDER BY z.rk, z.ord), '[]'::jsonb) FROM (
    SELECT s.rk, s.ord, s.o || jsonb_build_object('reason', CASE s.rk WHEN 1 THEN 'exact' WHEN 2 THEN 'contains' WHEN 3 THEN 'same_site' ELSE 'recent' END) AS j
      FROM (
        SELECT e.o, e.ord,
               CASE WHEN coalesce(btrim(p_hint), '') <> '' AND lower(e.o ->> 'label') = lower(btrim(p_hint)) THEN 1
                    WHEN coalesce(btrim(p_hint), '') <> '' AND lower(e.o ->> 'label') LIKE '%' || lower(btrim(p_hint)) || '%' THEN 2
                    WHEN p_site IS NOT NULL AND (e.o ->> 'site_id') = p_site::text THEN 3 ELSE 4 END AS rk
          FROM jsonb_array_elements(public.register_link_options(p_register, p_field, p_site, NULL)) WITH ORDINALITY e(o, ord)) s
     ORDER BY s.rk, s.ord LIMIT 3) z
$$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION register_link_suggest(text, text, uuid, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_link_suggest(text, text, uuid, text) TO pmis_app;
  END IF;
END $$;
