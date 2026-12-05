-- 5132_dq_far_end_checks (D31): two more checks of the Data quality report, both on the far-end of a site (the MW Far-end Site of its RF & Design
-- record). Fibre sites (Core, MFN, FN) have no uplink and no far-end: a far-end written there is flagged (N/A is the allowed way to say so). Only HUB
-- and Terminal sites have a far-end: one that is blank or N/A is flagged. The report queries are in the API (data-quality.service.ts, farEndCheckSql);
-- this migration only widens the closed list of checks and the default list of data_quality_normalize(), patched in place (anchored, idempotent, same
-- owner and rights). No table, column, grant, role, permission, trigger or RLS change; a saved setting keeps the checks the admin chose (the two new
-- checks are switched on in Settings > Data > Quality), an unsaved setting reads the new default.
-- Mirror: pmis/apps/api/prisma/migrations/5132_dq_far_end_checks/migration.sql (kept byte-identical).

DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.data_quality_normalize(jsonb,boolean)'::regprocedure);
  IF position('hub_terminal_missing_far_end' IN def) = 0 THEN
    n := replace(def, '"orphan_ids", "missing_photos"]', '"orphan_ids", "missing_photos", "hub_terminal_missing_far_end", "fibre_site_with_far_end"]');
    n := replace(n, '''orphan_ids'', ''missing_photos'']', '''orphan_ids'', ''missing_photos'', ''hub_terminal_missing_far_end'', ''fibre_site_with_far_end'']');
    IF n = def OR position('hub_terminal_missing_far_end' IN n) = 0 OR (length(n) - length(replace(n, 'hub_terminal_missing_far_end', ''))) / length('hub_terminal_missing_far_end') <> 2 THEN
      RAISE EXCEPTION 'data_quality_normalize() does not have the two check lists to patch';
    END IF;
    EXECUTE n;
  END IF;
  ALTER FUNCTION public.data_quality_normalize(jsonb, boolean) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.data_quality_normalize(jsonb, boolean) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.data_quality_normalize(jsonb, boolean) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION public.data_quality_normalize(jsonb, boolean) FROM pmis_app;
  END IF;
END $$;

-- Reconcile the row 475 planted: a settings row holds the default checks, so the patched function default never shows while the row
-- keeps the old list. When the stored list is still exactly the 475 default (nobody chose checks in Settings), the two far-end checks
-- join it; a list an admin already edited is their choice and stays untouched. Idempotent.
UPDATE settings
   SET value = jsonb_set(value, '{checks}', (value -> 'checks') || '["hub_terminal_missing_far_end", "fibre_site_with_far_end"]'::jsonb),
       updated_at = now()
 WHERE key = 'data_quality.report'
   AND value -> 'checks' = '["site_required_empty", "dates_out_of_order", "site_without_contractor", "orphan_ids", "missing_photos"]'::jsonb;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_quality_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'data_quality.report', 'checks_added', jsonb_build_array('hub_terminal_missing_far_end', 'fibre_site_with_far_end')),
        'D31: the two far-end checks of the Data quality report (migration 5132).');
