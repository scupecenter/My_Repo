-- 8930_incident_investigation_read: the investigation of one incident record,
-- with its CAPA actions, as one jsonb object (GAP2-09 record UI). Additive; no
-- new table, so no data_reset_plan row.
-- Mirror: db/sql/8930_incident_investigation_read.sql (kept identical to
-- prisma/migrations/8930_incident_investigation_read/migration.sql).
-- Reads follow the register rule: the area switch must be on (9120), and the
-- caller needs full access or the investigation's region (a row with no region
-- reads for every region holder, like a global register record). The
-- investigation carries lead_name and each CAPA action owner_name, the display
-- names the comments and ball-in-court panels already show. No new permission
-- key, grant widening or behaviour change.
CREATE OR REPLACE FUNCTION incident_investigation_json(p_incident_entity_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inv record;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  SELECT * INTO inv FROM public.incident_investigations WHERE incident_entity_id = p_incident_entity_id;
  IF inv.id IS NULL THEN RETURN jsonb_build_object('investigation', null, 'capa', '[]'::jsonb); END IF;
  IF NOT (public.app_is_full_access() OR public.app_region_read(false, inv.region_id)) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'investigation', to_jsonb(inv) || jsonb_build_object(
      'lead_name', (SELECT u.display_name FROM public.users u WHERE u.id = inv.lead_id)),
    'capa', coalesce((SELECT jsonb_agg(to_jsonb(c) || jsonb_build_object(
                        'owner_name', (SELECT u.display_name FROM public.users u WHERE u.id = c.owner_id))
                      ORDER BY c.created_at, c.id)
                       FROM public.incident_capa_actions c WHERE c.investigation_id = inv.id),
                     '[]'::jsonb));
END $$;

ALTER FUNCTION incident_investigation_json(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION incident_investigation_json(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION incident_investigation_json(uuid) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION incident_investigation_json(uuid) TO pmis_app;
  END IF;
END $$;
