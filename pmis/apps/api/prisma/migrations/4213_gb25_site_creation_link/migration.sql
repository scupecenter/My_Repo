-- 4213_gb25_site_creation_link: the site-creation record points at the site it created (registers best-practice review 2026-12-05, G-B25).
-- Mirror: db/sql/4213_gb25_site_creation_link.sql (kept identical to prisma/migrations/4213_gb25_site_creation_link/migration.sql).
--
-- G-B25: site_creation (069:89-91, disabled register — a Matrix-only row) creates sites but declares no link to the site it creates. The
-- link exists at the data level — site_drafts.site_id is set by site_create_apply on L2 approval, with CHECK (status = 'approved') =
-- (site_id IS NOT NULL) — but a reader only ever sees the raw site UUID: the API list/one already returns site_id, and site_draft_json()
-- returns the draft row as-is. What this migration adds:
--   1. site_creation_site(p_draft uuid): the created site of an approved draft, resolved ({id, site_code, name, name_ar, region_id,
--      overall_status}), or NULL when the draft has created no site yet or the site is outside the caller's regions (app_region_read).
--   2. site_draft_json() is patched in place (the 0407/0409 pattern: idempotent, raises when the anchor is gone) so every single-draft
--      response — create, save, submit, decide, discard — carries created_site next to site_id.
-- Why there is NO register_links row and NO register_field here, although the gap text asks for them: a register_links row must reference a
-- register_definitions row as its target (0409 FK), and 'sites' is not a register; and site_creation has no register_records rows at all
-- (its records are site_drafts, not register records), so a declared register field would be inert catalogue decoration that no read path
-- ever surfaces — the review itself criticises dead config (G-C3). The link is therefore declared and read where the record actually lives:
-- site_drafts.site_id (the FK, already there) + this resolved reader. Making site_creation a register_records-backed register, so that a
-- register_links declaration could land, is a bigger build and is left as a follow-up, not smuggled in here.
-- The link value is system-set, never typed: site_create_apply writes site_id in the same transaction that creates the site, so no
-- entry-time validation trigger is needed (nothing a user can type into it).
-- Additive; no table, no grant to a role, no permission change; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION site_creation_site(p_draft uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT CASE WHEN d.site_id IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object(
           'id', s.id, 'site_code', s.site_code, 'name', s.name, 'name_ar', s.name_ar, 'region_id', s.region_id, 'overall_status', s.overall_status)) END
    FROM public.site_drafts d JOIN public.sites s ON s.id = d.site_id
   WHERE d.id = p_draft AND public.app_region_read(false, s.region_id));
END $$;

-- site_draft_json(): also return the created site, resolved (patched in place, idempotent; the union of the draft row and created_site).
DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.site_draft_json(uuid)'::regprocedure);
  IF position('created_site' IN def) = 0 THEN
    n := replace(def, 'SELECT to_jsonb(d) FROM public.site_drafts d WHERE d.id = p_id',
                 'SELECT to_jsonb(d) || jsonb_build_object(''created_site'', public.site_creation_site(d.id)) FROM public.site_drafts d WHERE d.id = p_id');
    IF n = def THEN RAISE EXCEPTION 'site_draft_json() has no draft select to patch'; END IF;
    EXECUTE n;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION site_creation_site(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION site_creation_site(uuid) FROM PUBLIC;
  ALTER FUNCTION site_draft_json(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION site_draft_json(uuid) FROM PUBLIC;
END $$;
