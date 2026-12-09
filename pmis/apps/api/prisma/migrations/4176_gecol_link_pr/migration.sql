-- 4176_gecol_link_pr: grid power gets the auto-derived procurement link optical fiber has (AH-71 G-B11).
-- Mirror: db/sql/4176_gecol_link_pr.sql (kept identical to prisma/migrations/4176_gecol_link_pr/migration.sql).
--
-- Q56 (owner decision 2026-10-29): each team enters its own purchase request in its own register; the GECOL team enters the GECOL purchase
-- request in the GECOL register, and Procurement scope GECOL is refused as wrong_register (018). There is therefore NO scope-GECOL procurement
-- set: the link below is the latest approved, non-voided, non-cancelled Procurement record of the site, of ANY scope, with a non-empty PR number.
-- (Optical fiber has a scope of its own, HLC, and its link picks the latest approved scope-HLC request, 041.)
--
--   reg_gecol_pr(p_site)          the latest approved Procurement record of the site (any scope), by approval date then PR date
--   reg_gecol_link_pr()           BEFORE trigger b_reg_gecol_link_pr on register_records: on every entry write of a GECOL record it rewrites
--                                 procurement_record_id / pr_no from reg_gecol_pr(). While no approved order exists the typed values are LEFT
--                                 untouched (unlike 041 for HLC, which could strip them because hlc.pr_no was always derived): the typed Q56
--                                 PR number is the GECOL team's own entry and must not be silently erased.
--   gecol.procurement_record_id   becomes derived (read-only): the link is system-owned from here on, like hlc.procurement_record_id.
--                                 The form hides it and the save path refuses a typed value (field_read_only, Q45); the L1 names requests
--                                 through the purchase-requests panel (4178), not by typing an id.
--
-- Additive: one function, one trigger, one field flag. No table, no grant, no permission change; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

-- The latest approved, non-voided, non-cancelled Procurement record of the site, of any scope, with a PR number.
CREATE OR REPLACE FUNCTION reg_gecol_pr(p_site uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.id FROM public.register_records r
  WHERE r.register_key = 'procurement' AND r.site_id = p_site AND r.is_current AND r.state = 'approved'
    AND NOT public.proc_order_cancelled(r.data ->> 'order_status')
    AND btrim(coalesce(r.data ->> 'pr_no', '')) <> ''
  ORDER BY r.approved_at DESC NULLS LAST, (r.data ->> 'pr_date')::date DESC NULLS LAST, r.id
  LIMIT 1
$$;

-- The derived link of the GECOL record: rewritten on every entry write from the latest approved order of the site; left alone while there is none.
CREATE OR REPLACE FUNCTION reg_gecol_link_pr() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec uuid; pr_no text;
BEGIN
  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry')) THEN RETURN NEW; END IF;
  rec := public.reg_gecol_pr(NEW.site_id);
  IF rec IS NOT NULL THEN
    SELECT r.data ->> 'pr_no' INTO pr_no FROM public.register_records r WHERE r.id = rec;
    NEW.data := NEW.data || jsonb_build_object('procurement_record_id', rec::text, 'pr_no', pr_no);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_reg_gecol_link_pr ON register_records;
CREATE TRIGGER b_reg_gecol_link_pr BEFORE INSERT OR UPDATE ON register_records FOR EACH ROW
  WHEN (NEW.register_key = 'gecol') EXECUTE FUNCTION reg_gecol_link_pr();

-- The link is system-owned from here on: derived, so the form shows it read-only and the save path refuses a typed value (Q45).
UPDATE register_fields SET derived = true WHERE register_key = 'gecol' AND code = 'procurement_record_id';

SELECT tpl_sync_all();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('gecol_link_pr_applied', 'register_definitions', NULL,
        jsonb_build_object('link', 'gecol.procurement_record_id <- latest approved Procurement record of the site (any scope, Q56)', 'derived', true),
        'Migration 4176 (AH-71 G-B11): grid power gets the auto-derived procurement link optical fiber has.');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_gecol_pr(uuid)', 'reg_gecol_link_pr()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
