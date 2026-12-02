-- 3991: U-18, retire the legacy typed register tables, part 1 (spec docs/plans/specs/u18-legacy-register-retire.md).
--
-- WHY. The eleven typed tables below are projections of the register engine (reg_apply or the p4a change-control feeds write them on approval), or are
--   write-dead (quality_inspections, meetings, meeting_actions have no writer left). The live store is register_records. Keeping both means two places a
--   record can be "in", and readers that drift apart.
-- NO DATA IS LOST. Before any change, reg_projection_guard proves for every table that each row still has its register_records projection (count and key
--   match, per table); one orphan aborts the whole migration. meetings/meeting_actions are the special case: their store is the meetings register and a
--   meeting's old actions survive only when that meeting was converted (legacy_converted_at), so an unconverted meeting with actions aborts loudly.
-- WHAT THIS ADDS (exact names).
--   1. Function reg_projection_guard(text, text, text): the no-loss check. Owner pmis_definer, EXECUTE to pmis_definer only; it stays after the migration.
--   2. Writer removals: reg_apply loses its four projection branches (procurement, gecol, hlc, permits_hse) and stays as the shell its callers use;
--      p4a_feed_rf and p4a_feed_acquisition lose their typed-table INSERT (their site side effects stay, the acquisition sign-off read moves to
--      register_records); p4a_feed_readiness and p4a_feed_as_built are pure projections and are dropped with their dispatch arms; trigger zz_p4a_feed
--      is recreated without readiness_handover and as_built.
--   3. Reader repoint inside SQL: the readiness branch of view site360_master_values reads register_records.
--   4. Lists in step: site_merge_tables() loses the ten retired tables (issues stays until part 2); data_reset_plan() and data_reset_core() lose the
--      eleven names (patched in place, anchor-checked, the 1629 pattern).
--   5. Drops (eleven): meeting_actions, meetings, rf_design_records, acquisition_candidates, procurement_records, gecol_records, hlc_records,
--      permit_records, quality_inspections, readiness_handover, as_built_records. The prisma models go with them. No external foreign key references
--      any of them (audited); issues and risks keep theirs until part 2.
--   No new permission key, no role change, no setting key.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The no-loss guard (main's condition): one orphan aborts the migration.
--    Modes: 'link' (register_record_id -> register_records.id), 'entity' (id -> register_records.entity_id), 'as_built' (cw/te record id), 'meeting_actions'.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reg_projection_guard(p_table text, p_register_key text, p_mode text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE total bigint; orphans bigint;
BEGIN
  IF p_table !~ '^[a-z_]+$' OR p_register_key !~ '^[a-z_]+$' THEN RAISE EXCEPTION 'reg_projection_guard: bad name % / %', p_table, p_register_key; END IF;
  IF p_mode = 'link' THEN
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE t.register_record_id IS NULL OR NOT EXISTS (
                      SELECT 1 FROM public.register_records r WHERE r.id = t.register_record_id AND r.register_key = %L))
                    FROM public.%I t', p_register_key, p_table) INTO total, orphans;
  ELSIF p_mode = 'entity' THEN
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (
                      SELECT 1 FROM public.register_records r WHERE r.entity_id = t.id AND r.register_key = %L))
                    FROM public.%I t', p_register_key, p_table) INTO total, orphans;
  ELSIF p_mode = 'as_built' THEN
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (
                      SELECT 1 FROM public.register_records r WHERE r.register_key = %L AND r.id IN (t.cw_record_id, t.te_record_id)))
                    FROM public.%I t', p_register_key, p_table) INTO total, orphans;
  ELSIF p_mode = 'meeting_actions' THEN
    -- an old action survives only inside its meeting's converted register row
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (
                      SELECT 1 FROM public.meetings m JOIN public.register_records r ON r.entity_id = m.id AND r.register_key = %L
                      WHERE m.id = t.meeting_id AND r.data ? ''legacy_converted_at''))
                    FROM public.%I t', p_register_key, p_table) INTO total, orphans;
  ELSE
    RAISE EXCEPTION 'reg_projection_guard: unknown mode %', p_mode;
  END IF;
  IF orphans > 0 THEN
    RAISE EXCEPTION 'U-18 (3991): % has % of % row(s) without a register_records projection; the migration stops so no data is lost', p_table, orphans, total;
  END IF;
END $$;
ALTER FUNCTION public.reg_projection_guard(text, text, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.reg_projection_guard(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reg_projection_guard(text, text, text) TO pmis_definer;

DO $$
BEGIN
  PERFORM public.reg_projection_guard('rf_design_records', 'rf_design', 'link');
  PERFORM public.reg_projection_guard('acquisition_candidates', 'acquisition', 'link');
  PERFORM public.reg_projection_guard('procurement_records', 'procurement', 'link');
  PERFORM public.reg_projection_guard('gecol_records', 'gecol', 'link');
  PERFORM public.reg_projection_guard('hlc_records', 'hlc', 'link');
  PERFORM public.reg_projection_guard('permit_records', 'permits_hse', 'link');
  PERFORM public.reg_projection_guard('readiness_handover', 'readiness_handover', 'link');
  PERFORM public.reg_projection_guard('quality_inspections', 'quality', 'entity');
  PERFORM public.reg_projection_guard('meetings', 'meetings', 'entity');
  PERFORM public.reg_projection_guard('as_built_records', 'as_built', 'as_built');
  PERFORM public.reg_projection_guard('meeting_actions', 'meetings', 'meeting_actions');
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The writers stop writing the typed tables. Site side effects stay.
-- ---------------------------------------------------------------------------------------------------------------------
-- reg_apply (latest 041): the four projection branches go; the function stays for its callers.
CREATE OR REPLACE FUNCTION public.reg_apply(p_record uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  -- 3991 (U-18): the typed tables are retired; an approved record keeps its data in register_records only.
END $$;

-- p4a_feed_rf (latest 071): the rf_design_records INSERT goes; the site identity update (Master C:Q, Q476) is unchanged.
CREATE OR REPLACE FUNCTION p4a_feed_rf(p_record uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.register_records%ROWTYPE; d jsonb; s public.sites%ROWTYPE; s2 public.sites%ROWTYPE; scen text; changed jsonb := '{}'::jsonb; c text;
  new_lat numeric; new_lon numeric; fill boolean;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  d := r.data;
  -- the site identity (Master C:Q): only the values the record holds; an empty value never clears the site
  SELECT * INTO s FROM public.sites WHERE id = r.site_id FOR UPDATE;
  scen := d ->> 'site_scenario';
  -- Q476: the surveyed coordinates are written only while the site has none (a pair, in range); afterwards they change through a Change Control proposal only
  new_lat := public.p4a_num(d -> 'latitude');
  new_lon := public.p4a_num(d -> 'longitude');
  fill := s.latitude IS NULL AND s.longitude IS NULL AND new_lat IS NOT NULL AND new_lon IS NOT NULL AND abs(new_lat) <= 90 AND abs(new_lon) <= 180;
  UPDATE public.sites SET
    owner_site_id = coalesce(d ->> 'site_owner_id', owner_site_id), sub_region = coalesce(d ->> 'sub_region', sub_region),
    latitude = CASE WHEN fill THEN round(new_lat, 6) ELSE latitude END, longitude = CASE WHEN fill THEN round(new_lon, 6) ELSE longitude END,
    site_type = coalesce(d ->> 'site_type', site_type), site_scenario = coalesce(scen, site_scenario),
    delivery_scenario = CASE WHEN scen IN ('New Build', 'Expansion', 'Hot Swap', 'Cold Swap', 'Relocation') THEN replace(lower(scen), ' ', '_')::"DeliveryScenario" ELSE delivery_scenario END,
    tower_owner = coalesce(d ->> 'tower_owner', tower_owner), existing_or_new = coalesce(d ->> 'existing_or_new', existing_or_new), rt_or_gf = coalesce(d ->> 'rt_or_gf', rt_or_gf),
    tower_type = coalesce(d ->> 'tower_type', tower_type), tower_height_m = coalesce(public.p4a_num(d -> 'tower_height'), tower_height_m),
    rf_survey_date = coalesce(public.p4a_date(d ->> 'rf_survey_actual_date'), rf_survey_date)
  WHERE id = r.site_id RETURNING * INTO s2;
  FOREACH c IN ARRAY ARRAY['owner_site_id', 'sub_region', 'latitude', 'longitude', 'site_type', 'site_scenario', 'delivery_scenario', 'tower_owner', 'existing_or_new', 'rt_or_gf',
                           'tower_type', 'tower_height_m', 'rf_survey_date'] LOOP
    IF (to_jsonb(s) -> c) IS DISTINCT FROM (to_jsonb(s2) -> c) THEN changed := changed || jsonb_build_object(c, jsonb_build_object('before', to_jsonb(s) -> c, 'after', to_jsonb(s2) -> c)); END IF;
  END LOOP;
  IF changed <> '{}'::jsonb THEN
    UPDATE public.sites SET updated_at = clock_timestamp() WHERE id = r.site_id;
    PERFORM public.p4a_audit('site_identity_fed', 'site', r.site_id::text, NULL, jsonb_build_object('changes', changed, 'record_id', r.id),
      'approved RF & Design record version ' || r.version_no, r.site_id, r.region_id);
    IF changed ? 'delivery_scenario' THEN PERFORM public.p4a_hook('wf_apply_applicability', r.site_id); END IF;
    PERFORM public.calc_refresh_site(r.site_id);
  END IF;
END $$;

-- p4a_feed_acquisition (061): the acquisition_candidates INSERT goes; the sign-off of the selected candidate is read from the register (Master T).
CREATE OR REPLACE FUNCTION p4a_feed_acquisition(p_record uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; old_d date; new_d date;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  -- Master T: the contract sign-off of the selected candidate (none selected = no acquisition date)
  SELECT acquisition_date INTO old_d FROM public.sites WHERE id = r.site_id;
  SELECT max(public.p4a_date(x.data ->> 'contract_signoff_date')) INTO new_d FROM public.register_records x
   WHERE x.register_key = 'acquisition' AND x.site_id = r.site_id AND x.is_current AND x.state = 'approved' AND x.data ->> 'selected' = 'Yes';
  IF new_d IS DISTINCT FROM old_d THEN
    UPDATE public.sites SET acquisition_date = new_d, updated_at = clock_timestamp() WHERE id = r.site_id;
    PERFORM public.p4a_audit('site_acquisition_fed', 'site', r.site_id::text, jsonb_build_object('acquisition_date', old_d), jsonb_build_object('acquisition_date', new_d, 'record_id', r.id),
      'approved Acquisition record (Master T)', r.site_id, r.region_id);
  END IF;
END $$;

-- readiness and as_built were pure projections: their arms and functions go.
DROP FUNCTION public.p4a_feed_readiness(uuid);
DROP FUNCTION public.p4a_feed_as_built(uuid);

CREATE OR REPLACE FUNCTION p4a_feed_on_approved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  CASE NEW.register_key
    WHEN 'change_control' THEN PERFORM public.p4a_feed_change(NEW.id);
    WHEN 'rf_design' THEN IF NEW.site_id IS NOT NULL THEN PERFORM public.p4a_feed_rf(NEW.id); END IF;
    WHEN 'acquisition' THEN IF NEW.site_id IS NOT NULL THEN PERFORM public.p4a_feed_acquisition(NEW.id); END IF;
    WHEN 'issues', 'risks' THEN PERFORM public.p4a_feed_issue_risk(NEW.id);
    ELSE NULL;
  END CASE;
  RETURN NULL;
END $$;
DROP TRIGGER zz_p4a_feed ON public.register_records;
CREATE TRIGGER zz_p4a_feed AFTER UPDATE OF state ON register_records
  FOR EACH ROW WHEN (NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved'
                     AND NEW.register_key IN ('change_control', 'rf_design', 'acquisition', 'issues', 'risks'))
  EXECUTE FUNCTION p4a_feed_on_approved();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The one SQL reader inside a view: the readiness branch of site360_master_values reads the register (0121, Master EW5/FK5). The latest
--    definition (0132) is re-stated with the branch repointed; the column list is unchanged.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW site360_master_values WITH (security_invoker = true) AS
SELECT x.site_id, x.ord, x.value, 'site'::text AS kind, NULL::text AS register_key,
  'site'::text AS src_kind, NULL::text AS src_ref, NULL::uuid AS src_id, x.field AS src_field
FROM (
  SELECT s.id AS site_id, v.ord, v.value, v.field
  FROM sites s
  JOIN regions r ON r.id = s.region_id
  LEFT JOIN clusters c ON c.id = s.cluster_id
  CROSS JOIN LATERAL (VALUES
    (2, s.site_code::text, 'site_code'), (3, s.owner_site_id, 'owner_site_id'), (4, s.name, 'name'), (5, r.name_en, 'region_id'),
    (6, s.sub_region, 'sub_region'), (7, c.cluster_code, 'cluster_id'),
    (8, s.latitude::text, 'latitude'), (9, s.longitude::text, 'longitude'), (10, s.site_type, 'site_type'), (11, s.site_scenario, 'site_scenario'),
    (12, s.uplink_site, 'uplink_site'), (13, s.tower_owner, 'tower_owner'),
    (14, s.existing_or_new, 'existing_or_new'), (15, s.rt_or_gf, 'rt_or_gf'), (16, s.tower_type, 'tower_type'), (17, s.tower_height_m::text, 'tower_height_m'),
    (19, s.rf_survey_date::text, 'rf_survey_date'), (20, s.acquisition_date::text, 'acquisition_date'), (24, s.project_phase, 'project_phase'),
    (25, s.delivery_batch, 'delivery_batch'),
    (26, s.delivery_scenario::text, 'delivery_scenario'), (27, s.scope_tower_erection::text, 'scope_tower_erection'),
    (28, s.scope_site_adaption::text, 'scope_site_adaption'), (29, s.scope_gecol_power::text, 'scope_gecol_power'),
    (30, s.scope_hlc_fiber::text, 'scope_hlc_fiber'), (31, s.scope_te_full::text, 'scope_te_full'),
    (32, s.scope_te_ip_router_only::text, 'scope_te_ip_router_only'), (33, s.cw_delivery_model, 'cw_delivery_model'),
    (180, s.current_milestone, 'current_milestone'), (181, s.next_milestone, 'next_milestone'), (182, s.overall_status::text, 'overall_status')
  ) AS v(ord, value, field)
  WHERE s.is_active
) x
UNION ALL
-- task-backed columns (0121: read from site360_task_cells; the source is the instance whose value is shown)
SELECT t.site_id, t.ord,
  CASE WHEN bool_or(t.projection = 'latest') THEN max(t.value) ELSE min(t.value) END AS value,
  'task'::text AS kind,
  NULL::text AS register_key,
  CASE WHEN bool_or(t.is_milestone_task) THEN 'milestone' ELSE 'task' END AS src_kind,
  'task'::text AS src_ref,
  CASE WHEN bool_or(t.projection = 'latest') THEN (array_agg(t.task_id ORDER BY t.value DESC NULLS LAST, t.task_id))[1]
       ELSE (array_agg(t.task_id ORDER BY t.value ASC NULLS LAST, t.task_id))[1] END AS src_id,
  CASE WHEN bool_or(t.projection = 'latest') THEN (array_agg(t.field_key ORDER BY t.value DESC NULLS LAST, t.task_id))[1]
       ELSE (array_agg(t.field_key ORDER BY t.value ASC NULLS LAST, t.task_id))[1] END AS src_field
FROM site360_task_cells t
GROUP BY t.site_id, t.ord
UNION ALL
-- register-owned columns: the current record of the site in the source register (its external party, or a field of its data)
SELECT s.id AS site_id, mc.ord, rv.value, 'register'::text AS kind, x.register_key,
  'register'::text, 'register'::text, rv.id, x.field_code
FROM sites s
JOIN task_definitions td ON td.workflow_id = s.workflow_version_id
JOIN task_field_sources x ON x.task_code = td.code AND x.is_active AND x.master_col IS NOT NULL
JOIN master_columns mc ON mc.letter = x.master_col
LEFT JOIN LATERAL (
  SELECT CASE WHEN x.field_code = 'external_party_id' THEN ep.name ELSE rr.data ->> x.field_code END AS value, rr.id
  FROM register_records rr
  LEFT JOIN external_parties ep ON ep.id = rr.external_party_id
  WHERE rr.register_key = x.register_key AND rr.site_id = s.id AND rr.is_current AND rr.voided_at IS NULL
    AND (x.record_type IS NULL OR rr.record_type = x.record_type)
  ORDER BY rr.version_no DESC
  LIMIT 1
) rv ON true
WHERE s.is_active
UNION ALL
-- issue columns (GA:GE): the open issue of the site first, else the latest one
SELECT i.site_id, v.ord, v.value, 'issue'::text AS kind, 'issues'::text AS register_key,
  'register'::text, 'register'::text, i.register_record_id, v.field
FROM (
  SELECT DISTINCT ON (iss.site_id) iss.site_id, iss.title, iss.detail, iss.owner_text, iss.owner_id, iss.raised_date, iss.status, iss.register_record_id
  FROM issues iss
  ORDER BY iss.site_id, (iss.status = 'closed'), iss.raised_date DESC, iss.id
) i
LEFT JOIN users u ON u.id = i.owner_id
CROSS JOIN LATERAL (VALUES
  (183, i.title, 'title'), (184, coalesce(i.owner_text, u.display_name), 'owner'), (185, i.raised_date::text, 'raised_date'),
  (186, i.status::text, 'status'), (187, i.detail, 'detail')
) AS v(ord, value, field)
UNION ALL
-- calc columns held by the procurement register (AJ, AK; 0119): the first order of the site whose scope is a CW contractor scope of the
-- workbook (Master!AJ5 / AK5: every scope except GECOL, TE Installation, CW Dismantle, TE Dismantle, STA and ST, i.e. CW, Tower Erection and
-- Site Adaption) and whose order is neither cancelled nor rejected; a record whose register version was voided does not count either
SELECT f.site_id, v.ord, v.value, 'register'::text AS kind, 'procurement'::text AS register_key,
  'register'::text, 'register'::text, f.register_record_id, v.field
FROM (
  SELECT DISTINCT ON (pr.site_id) pr.site_id, pr.party_id, pr.team_id, pr.register_record_id
  FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'scope' AS scope, r.data ->> 'delivery' AS delivery, r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'pr_date', '')::date AS pr_date,
      r.data ->> 'po_wo_no' AS po_wo_no, NULLIF(r.data ->> 'po_wo_date', '')::date AS po_wo_date,
      r.external_party_id AS party_id, NULLIF(r.data ->> 'team_id', '')::uuid AS team_id, r.data ->> 'order_status' AS order_status,
      NULLIF(r.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, r.data ->> 'remark' AS remark, r.custom
    FROM register_records r WHERE r.register_key = 'procurement' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) pr
  WHERE pr.scope IN ('CW', 'Tower Erection', 'Site Adaption')
    AND NOT coalesce(proc_order_cancelled(pr.order_status), false)
    AND coalesce(pr.order_status, '') !~* '^\s*reject'
  ORDER BY pr.site_id, coalesce(pr.po_wo_date, pr.pr_date) NULLS LAST, pr.id
) f
JOIN sites s ON s.id = f.site_id AND s.is_active
CROSS JOIN LATERAL (VALUES (36, site360_party_name(f.party_id), 'party_id'), (37, site360_team_name(f.team_id), 'team_id')) AS v(ord, value, field)
UNION ALL
-- BW GECOL Status (0119): the workbook formula (Master!BW5 over GECOL!R) from the GECOL scope AC and the approved GECOL record of the site
SELECT s.id, 75,
  CASE
    WHEN s.scope_gecol_power::text = 'na' THEN 'N/A'
    WHEN g.site_id IS NOT NULL THEN
      CASE WHEN s.scope_gecol_power::text = 'yes' AND g.power_on_date BETWEEN DATE '2020-01-01' AND DATE '2035-12-31' THEN 'Done' ELSE 'Pending' END
    WHEN s.scope_gecol_power::text = 'yes' THEN 'Pending'
  END,
  'register'::text, 'gecol'::text,
  'derived'::text, CASE WHEN g.register_record_id IS NOT NULL THEN 'register' END, g.register_record_id, 'power_on_date'::text
FROM sites s
LEFT JOIN (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'request_date', '')::date AS request_date,
      NULLIF(r.data ->> 'power_on_date', '')::date AS power_on_date
    FROM register_records r WHERE r.register_key = 'gecol' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) g ON g.site_id = s.id
WHERE s.is_active
  AND (s.scope_gecol_power::text IN ('na', 'yes') OR g.site_id IS NOT NULL)
UNION ALL
-- AL CW Access Date: the earliest approved "Access - CW" permit of the site
SELECT p.site_id, 38, min(p.valid_from)::text, 'register'::text, 'permits_hse'::text,
  'register'::text, 'register'::text, (array_agg(p.register_record_id ORDER BY p.valid_from, p.id))[1], 'valid_from'::text
FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'permit_type' AS permit_type, r.data ->> 'status' AS status,
      NULLIF(r.data ->> 'valid_from', '')::date AS valid_from, NULLIF(r.data ->> 'valid_to', '')::date AS valid_to
    FROM register_records r WHERE r.register_key = 'permits_hse' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) p
JOIN sites s ON s.id = p.site_id AND s.is_active
WHERE p.permit_type = 'Access - CW' AND p.status = 'Approved' AND p.valid_from IS NOT NULL
GROUP BY p.site_id
UNION ALL
-- BX HLC Fiber Status (the workbook's tblFiber Status, from the HLC scope AD)
SELECT s.id, 76,
  CASE
    WHEN s.scope_hlc_fiber::text = 'na' THEN 'N/A'
    WHEN h.site_id IS NOT NULL THEN
      CASE WHEN s.scope_hlc_fiber::text = 'yes' AND h.installation_date BETWEEN DATE '2020-01-01' AND DATE '2035-12-31' THEN 'Done' ELSE 'Pending' END
    WHEN s.scope_hlc_fiber::text = 'yes' THEN 'Pending'
  END,
  'register'::text, 'hlc'::text,
  'derived'::text, CASE WHEN h.register_record_id IS NOT NULL THEN 'register' END, h.register_record_id, 'installation_date'::text
FROM sites s
LEFT JOIN (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'request_no' AS request_no, NULLIF(r.data ->> 'request_date', '')::date AS request_date,
      NULLIF(r.data ->> 'installation_date', '')::date AS installation_date,
      NULLIF(r.data ->> 'procurement_record_id', '')::uuid AS procurement_record_id
    FROM register_records r WHERE r.register_key = 'hlc' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) h ON h.site_id = s.id
WHERE s.is_active
  AND (s.scope_hlc_fiber::text IN ('na', 'yes') OR h.site_id IS NOT NULL)

UNION ALL
-- AH PR Status and AI PO / WO Status (owner decision 2026-11-15, decision 1): the Master formulas
SELECT x.site_id, v.ord, v.value, 'register'::text AS kind, 'procurement'::text AS register_key,
  'derived'::text, NULL::text, NULL::uuid, NULL::text
FROM (
  SELECT s.id AS site_id, s.scope_tower_erection, s.scope_site_adaption, s.cw_delivery_model,
    (s.scope_tower_erection IS NULL OR s.scope_site_adaption IS NULL OR s.scope_gecol_power IS NULL OR s.scope_hlc_fiber IS NULL
      OR s.scope_te_full IS NULL OR s.scope_te_ip_router_only IS NULL) AS any_blank,
    (SELECT count(*) FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'scope' AS scope, r.data ->> 'delivery' AS delivery, r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'pr_date', '')::date AS pr_date,
      r.data ->> 'po_wo_no' AS po_wo_no, NULLIF(r.data ->> 'po_wo_date', '')::date AS po_wo_date,
      r.external_party_id AS party_id, NULLIF(r.data ->> 'team_id', '')::uuid AS team_id, r.data ->> 'order_status' AS order_status,
      NULLIF(r.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, r.data ->> 'remark' AS remark, r.custom
    FROM register_records r WHERE r.register_key = 'procurement' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) pr WHERE pr.site_id = s.id AND pr.scope IN ('Tower Erection', 'CW')
       AND NOT coalesce(proc_order_cancelled(pr.order_status), false) AND coalesce(pr.order_status, '') <> 'Rejected'
       AND pr.pr_date >= DATE '2020-01-01') AS te_pr,
    (SELECT count(*) FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'scope' AS scope, r.data ->> 'delivery' AS delivery, r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'pr_date', '')::date AS pr_date,
      r.data ->> 'po_wo_no' AS po_wo_no, NULLIF(r.data ->> 'po_wo_date', '')::date AS po_wo_date,
      r.external_party_id AS party_id, NULLIF(r.data ->> 'team_id', '')::uuid AS team_id, r.data ->> 'order_status' AS order_status,
      NULLIF(r.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, r.data ->> 'remark' AS remark, r.custom
    FROM register_records r WHERE r.register_key = 'procurement' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) pr WHERE pr.site_id = s.id AND pr.scope IN ('Site Adaption', 'CW')
       AND NOT coalesce(proc_order_cancelled(pr.order_status), false) AND coalesce(pr.order_status, '') <> 'Rejected'
       AND pr.pr_date >= DATE '2020-01-01') AS sa_pr,
    (SELECT count(*) FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'scope' AS scope, r.data ->> 'delivery' AS delivery, r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'pr_date', '')::date AS pr_date,
      r.data ->> 'po_wo_no' AS po_wo_no, NULLIF(r.data ->> 'po_wo_date', '')::date AS po_wo_date,
      r.external_party_id AS party_id, NULLIF(r.data ->> 'team_id', '')::uuid AS team_id, r.data ->> 'order_status' AS order_status,
      NULLIF(r.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, r.data ->> 'remark' AS remark, r.custom
    FROM register_records r WHERE r.register_key = 'procurement' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) pr WHERE pr.site_id = s.id AND pr.scope IN ('Tower Erection', 'CW')
       AND NOT coalesce(proc_order_cancelled(pr.order_status), false) AND coalesce(pr.order_status, '') <> 'Rejected'
       AND pr.po_wo_date >= DATE '2020-01-01') AS te_po,
    (SELECT count(*) FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'scope' AS scope, r.data ->> 'delivery' AS delivery, r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'pr_date', '')::date AS pr_date,
      r.data ->> 'po_wo_no' AS po_wo_no, NULLIF(r.data ->> 'po_wo_date', '')::date AS po_wo_date,
      r.external_party_id AS party_id, NULLIF(r.data ->> 'team_id', '')::uuid AS team_id, r.data ->> 'order_status' AS order_status,
      NULLIF(r.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, r.data ->> 'remark' AS remark, r.custom
    FROM register_records r WHERE r.register_key = 'procurement' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) pr WHERE pr.site_id = s.id AND pr.scope IN ('Site Adaption', 'CW')
       AND NOT coalesce(proc_order_cancelled(pr.order_status), false) AND coalesce(pr.order_status, '') <> 'Rejected'
       AND pr.po_wo_date >= DATE '2020-01-01') AS sa_po
  FROM sites s
  WHERE s.is_active
) x
CROSS JOIN LATERAL (VALUES
  (34, CASE
     WHEN x.any_blank THEN 'Pending'
     WHEN (x.scope_tower_erection = 'na' AND x.scope_site_adaption = 'na') OR x.cw_delivery_model = 'In-House' THEN 'N/A'
     WHEN coalesce(x.cw_delivery_model, '') = '' THEN 'Pending'
     WHEN (x.scope_tower_erection IS DISTINCT FROM 'yes' OR x.te_pr > 0) AND (x.scope_site_adaption IS DISTINCT FROM 'yes' OR x.sa_pr > 0) THEN 'Done'
     ELSE 'Pending' END),
  (35, CASE
     WHEN x.any_blank THEN 'Pending'
     WHEN x.scope_tower_erection = 'na' AND x.scope_site_adaption = 'na' THEN 'N/A'
     WHEN (x.scope_tower_erection IS DISTINCT FROM 'yes' OR x.te_po > 0) AND (x.scope_site_adaption IS DISTINCT FROM 'yes' OR x.sa_po > 0) THEN 'Done'
     ELSE 'Pending' END)
) AS v(ord, value)
UNION ALL
-- gate readiness columns (owner decision 2026-11-15, decision 2): the date of the milestone before the gate, once it is approved
SELECT s.id AS site_id, mc.ord, to_char(coalesce(ti.actual_date, ti.approved_date), 'YYYY-MM-DD') AS value, 'task'::text AS kind, NULL::text AS register_key,
  'milestone'::text, 'task'::text, ti.id, CASE WHEN ti.actual_date IS NOT NULL THEN 'actual_date' ELSE 'approved_date' END
FROM sites s
JOIN phase_gate_rules g ON g.workflow_id = s.workflow_version_id AND g.is_active AND g.master_export_column IS NOT NULL
JOIN master_columns mc ON mc.letter = g.master_export_column
JOIN stage_definitions sd ON sd.workflow_id = g.workflow_id AND sd.code = g.from_code AND sd.is_active
JOIN task_definitions td ON td.stage_id = sd.id AND td.is_milestone_task
JOIN task_instances ti ON ti.site_id = s.id AND ti.task_def_id = td.id AND ti.state = 'approved'
WHERE s.is_active
  AND coalesce(ti.actual_date, ti.approved_date) BETWEEN DATE '2020-01-01' AND DATE '2035-12-31'
UNION ALL
-- R Configuration (WL/MW/IP/PWR) (0119): the field `configuration` of the site's As-Built TE part in force (the approved version)
SELECT c.site_id, 18, c.value, 'register'::text, 'as_built'::text,
  'register'::text, 'register'::text, c.id, 'configuration'::text
FROM (
  SELECT DISTINCT ON (rr.site_id) rr.site_id, rr.data ->> 'configuration' AS value, rr.id
  FROM register_records rr
  WHERE rr.register_key = 'as_built' AND rr.record_type = 'te_part' AND rr.is_current AND rr.state = 'approved' AND rr.voided_at IS NULL
    AND nullif(btrim(rr.data ->> 'configuration'), '') IS NOT NULL
  ORDER BY rr.site_id, rr.version_no DESC, rr.id
) c
JOIN sites s ON s.id = c.site_id AND s.is_active
UNION ALL
-- 0121: the Baseline columns (U, AV, BO, BY, CT, DO, EK, ER, EX, FL): the baseline date of the milestone in the latest approved baseline version of
-- the site (MAXIFS over the Current approved baseline of the workbook; the rule of the site page). The baseline column is the Master column just
-- before the milestone column of the stage.
SELECT b.site_id, mc.ord, b.baseline_date::text, 'site'::text, NULL::text,
  'baseline'::text, 'baseline'::text, b.version_id, b.milestone_code
FROM (
  SELECT DISTINCT ON (be.site_id, be.milestone_code) be.site_id, be.milestone_code, be.baseline_date, be.version_id
  FROM baseline_entries be
  JOIN baseline_versions bv ON bv.id = be.version_id AND bv.status = 'approved'
  ORDER BY be.site_id, be.milestone_code, bv.version DESC
) b
JOIN sites s ON s.id = b.site_id AND s.is_active
JOIN stage_definitions sd ON sd.workflow_id = s.workflow_version_id AND sd.code = b.milestone_code AND sd.master_export_column IS NOT NULL
JOIN master_columns mm ON mm.letter = sd.master_export_column
JOIN master_columns mc ON mc.ord = mm.ord - 1 AND mc.source_kind = 'baseline'
WHERE b.baseline_date IS NOT NULL
UNION ALL
-- 0121: AR / AS CW Survey & Analysis Report Submitted / Approved Date: task B5 (STA / ST analysis report); a template mapping of the column wins
SELECT s.id, v.ord, v.value, 'task'::text, NULL::text,
  'task'::text, 'task'::text, ti.id, v.field
FROM sites s
JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = 'B5'
JOIN task_instances ti ON ti.site_id = s.id AND ti.task_def_id = td.id
CROSS JOIN LATERAL (VALUES (44, ti.submitted_date::text, 'submitted_date'), (45, ti.approved_date::text, 'approved_date')) AS v(ord, value, field)
WHERE s.is_active AND v.value IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM template_task_fields m JOIN master_columns mx ON mx.letter = m.master_col WHERE mx.ord = v.ord AND m.is_active)
UNION ALL
-- 0121: CB TE Access Date: the earliest approved "Access - TE" permit of the site (Master!CB5, as AL)
SELECT p.site_id, 80, min(p.valid_from)::text, 'register'::text, 'permits_hse'::text,
  'register'::text, 'register'::text, (array_agg(p.register_record_id ORDER BY p.valid_from, p.id))[1], 'valid_from'::text
FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'permit_type' AS permit_type, r.data ->> 'status' AS status,
      NULLIF(r.data ->> 'valid_from', '')::date AS valid_from, NULLIF(r.data ->> 'valid_to', '')::date AS valid_to
    FROM register_records r WHERE r.register_key = 'permits_hse' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) p
JOIN sites s ON s.id = p.site_id AND s.is_active
WHERE p.permit_type = 'Access - TE' AND p.status = 'Approved' AND p.valid_from IS NOT NULL
GROUP BY p.site_id
UNION ALL
-- 0121: CE Vendor Team: the team of the first order of scope "TE Installation" that is neither cancelled nor rejected (Master!CE5)
SELECT f.site_id, 83, site360_team_name(f.team_id), 'register'::text, 'procurement'::text,
  'register'::text, 'register'::text, f.register_record_id, 'team_id'::text
FROM (
  SELECT DISTINCT ON (pr.site_id) pr.site_id, pr.team_id, pr.register_record_id
  FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'scope' AS scope, r.data ->> 'delivery' AS delivery, r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'pr_date', '')::date AS pr_date,
      r.data ->> 'po_wo_no' AS po_wo_no, NULLIF(r.data ->> 'po_wo_date', '')::date AS po_wo_date,
      r.external_party_id AS party_id, NULLIF(r.data ->> 'team_id', '')::uuid AS team_id, r.data ->> 'order_status' AS order_status,
      NULLIF(r.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, r.data ->> 'remark' AS remark, r.custom
    FROM register_records r WHERE r.register_key = 'procurement' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) pr
  WHERE pr.scope = 'TE Installation'
    AND NOT coalesce(proc_order_cancelled(pr.order_status), false)
    AND coalesce(pr.order_status, '') !~* '^\s*reject'
  ORDER BY pr.site_id, coalesce(pr.po_wo_date, pr.pr_date) NULLS LAST, pr.id
) f
JOIN sites s ON s.id = f.site_id AND s.is_active
UNION ALL
-- 0121: CZ RSL Deviation (dB): CY (MW Measured RSL) minus the RSL of the approved As-Built TE part, both numbers, the As-Built RSL not 0 (Master!CZ5)
SELECT c.site_id, 104, trim_scale(c.value::numeric - a.rsl::numeric)::text, 'register'::text, 'as_built'::text,
  'derived'::text, 'register'::text, a.id, 'rsl'::text
FROM (
  SELECT DISTINCT ON (tc.site_id) tc.site_id, btrim(tc.value) AS value
  FROM site360_task_cells tc
  WHERE tc.letter = 'CY' AND tc.value ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'
  ORDER BY tc.site_id, tc.task_id
) c
JOIN (
  SELECT DISTINCT ON (rr.site_id) rr.site_id, rr.id, btrim(rr.data ->> 'rsl') AS rsl
  FROM register_records rr
  WHERE rr.register_key = 'as_built' AND rr.record_type = 'te_part' AND rr.is_current AND rr.state = 'approved' AND rr.voided_at IS NULL
    AND rr.data ->> 'rsl' ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'
  ORDER BY rr.site_id, rr.version_no DESC, rr.id
) a ON a.site_id = c.site_id
WHERE a.rsl::numeric <> 0
UNION ALL
-- 0121: DG Outage Duration (wd): from Window Start (DD) and Window End (DE), both valid dates (Master!DG5)
SELECT w.site_id, 111,
  CASE WHEN w.e < w.s THEN 'Date Error' ELSE cal_workdays_between(w.s, w.e)::text END,
  'task'::text, NULL::text,
  'derived'::text, 'task'::text, w.task_id, 'window_start, window_end'::text
FROM (
  SELECT tc.site_id, (array_agg(tc.task_id ORDER BY tc.task_id))[1] AS task_id,
    max(site360_date(tc.value)) FILTER (WHERE tc.letter = 'DD') AS s,
    max(site360_date(tc.value)) FILTER (WHERE tc.letter = 'DE') AS e
  FROM site360_task_cells tc
  WHERE tc.letter IN ('DD', 'DE')
  GROUP BY tc.site_id
) w
WHERE w.s BETWEEN DATE '2020-01-01' AND DATE '2035-12-31' AND w.e BETWEEN DATE '2020-01-01' AND DATE '2035-12-31'
UNION ALL
-- 0121: DH Legacy Dismantle Due: Cold Swap only, the On-Air date (DP) plus the maximum working days of SLA rule S-5 (Master!DH5)
SELECT s.id, 112, cal_add_workdays(dp.d, coalesce(r.max_working_days, 0))::text, 'task'::text, NULL::text,
  'derived'::text, 'task'::text, dp.task_id, 'actual_date + S-5'::text
FROM sites s
JOIN (
  SELECT DISTINCT ON (tc.site_id) tc.site_id, tc.task_id, site360_date(tc.value) AS d
  FROM site360_task_cells tc
  WHERE tc.letter = 'DP'
  ORDER BY tc.site_id, tc.value DESC NULLS LAST, tc.task_id
) dp ON dp.site_id = s.id
LEFT JOIN LATERAL (
  SELECT r.max_working_days
  FROM sla_rules r
  WHERE r.code = 'S-5' AND r.is_active
    AND (r.region_id IS NULL OR r.region_id = s.region_id)
    AND (r.scenario IS NULL OR r.scenario = s.delivery_scenario)
    AND r.effective_from <= dp.d AND (r.effective_to IS NULL OR r.effective_to > dp.d)
    AND (r.rule_set_id IS NULL OR EXISTS (SELECT 1 FROM sla_rule_sets rs WHERE rs.id = r.rule_set_id AND rs.status = 'published'))
  ORDER BY (r.region_id IS NOT NULL)::int * 2 + (r.scenario IS NOT NULL)::int DESC, r.effective_from DESC
  LIMIT 1
) r ON true
WHERE s.is_active AND s.delivery_scenario::text = 'cold_swap'
  AND dp.d BETWEEN DATE '2020-01-01' AND DATE '2035-12-31'
UNION ALL
-- 0121: DI Rollback Count: the approved (or applied) Change Control records of type "Cutover Rollback" of the site, 0 when none (Master!DI5)
SELECT s.id, 113,
  (SELECT count(*) FROM change_requests c
   WHERE c.site_id = s.id AND c.change_type = 'Cutover Rollback' AND c.status::text IN ('approved', 'applied') AND NOT coalesce(c.withdrawn, false))::text,
  'register'::text, 'change_control'::text,
  'derived'::text, NULL::text, NULL::uuid, 'change_type'::text
FROM sites s
WHERE s.is_active
UNION ALL
-- 0121: EN Cluster ID (= G) and EQ KPI Source Validation (Master!EN5, EQ5)
SELECT s.id, v.ord, v.value, 'task'::text, NULL::text,
  'derived'::text, NULL::text, NULL::uuid, v.field
FROM sites s
LEFT JOIN clusters c ON c.id = s.cluster_id
CROSS JOIN LATERAL (VALUES
  (144, nullif(c.cluster_code, ''), 'cluster_id'),
  (147, CASE
     WHEN nullif(c.cluster_code, '') IS NULL THEN 'Missing Cluster ID'
     ELSE CASE (SELECT count(DISTINCT s2.id) FROM sites s2 JOIN site360_task_cells e ON e.site_id = s2.id AND e.letter = 'EP'
                WHERE s2.cluster_id = s.cluster_id AND s2.is_active AND site360_date(e.value) IS NOT NULL)
            WHEN 0 THEN 'No Source' WHEN 1 THEN 'Valid' ELSE 'Multiple Sources' END
   END, 'cluster_id, EP')
) AS v(ord, value, field)
WHERE s.is_active AND v.value IS NOT NULL
UNION ALL
-- 0121: EW HOTO Package Date (the HOTO Package Valid Date: the later of the HOTO Package Actual Date and the Site Access & Keys Handover Date, both
-- valid) and FK Contractual Obligations Closure Date, from the approved Readiness & Handover record of the site (Master!EW5, FK5)
SELECT rr.site_id, v.ord, v.value, 'register'::text, 'readiness_handover'::text,
  'register'::text, 'register'::text, rr.id, v.field
FROM (SELECT DISTINCT ON (entity_id) * FROM public.register_records WHERE register_key = 'readiness_handover' AND state = 'approved' ORDER BY entity_id, version DESC) rr
JOIN sites s ON s.id = rr.site_id AND s.is_active
CROSS JOIN LATERAL (SELECT site360_date(rr.data ->> 'hoto_package_actual_date') AS h, site360_date(rr.data ->> 'access_keys_handover_date') AS k) d
CROSS JOIN LATERAL (VALUES
  (153, CASE WHEN d.h BETWEEN DATE '2020-01-01' AND DATE '2035-12-31' AND d.k BETWEEN DATE '2020-01-01' AND DATE '2035-12-31'
             THEN greatest(d.h, d.k)::text END, 'hoto_package_actual_date, access_keys_handover_date'),
  (167, site360_date(rr.data ->> 'obligations_closure_date')::text, 'obligations_closure_date')
) AS v(ord, value, field)
WHERE v.value IS NOT NULL
UNION ALL
-- 0121: FA / FB CW DLP Start and End (Master!FA5, FB5: BV when valid; plus CWDLPDays) and FF / FG TE DLP Start and End (FF5, FG5: EL when valid;

-- ---------------------------------------------------------------------------------------------------------------------

-- ---------------------------------------------------------------------------------------------------------------------
-- 3b. v_purchase_requests (latest 041): the register request list, repointed to the approved register records
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_purchase_requests WITH (security_invoker = true) AS
  SELECT 'procurement'::text AS register_key, p.id AS record_id, p.site_id, p.region_id, p.scope, p.pr_no AS request_no, p.pr_date AS request_date
  FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'scope' AS scope, r.data ->> 'delivery' AS delivery, r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'pr_date', '')::date AS pr_date,
      r.data ->> 'po_wo_no' AS po_wo_no, NULLIF(r.data ->> 'po_wo_date', '')::date AS po_wo_date,
      r.external_party_id AS party_id, NULLIF(r.data ->> 'team_id', '')::uuid AS team_id, r.data ->> 'order_status' AS order_status,
      NULLIF(r.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, r.data ->> 'remark' AS remark, r.custom
    FROM register_records r WHERE r.register_key = 'procurement' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) p
  WHERE p.pr_no IS NOT NULL OR p.pr_date IS NOT NULL
  UNION ALL
  SELECT 'gecol'::text, g.id, g.site_id, g.region_id, 'GECOL'::text, g.pr_no, g.request_date
  FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'request_date', '')::date AS request_date,
      NULLIF(r.data ->> 'power_on_date', '')::date AS power_on_date
    FROM register_records r WHERE r.register_key = 'gecol' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) g
  WHERE g.pr_no IS NOT NULL OR g.request_date IS NOT NULL
  UNION ALL
  SELECT 'hlc'::text, h.id, h.site_id, h.region_id, 'HLC'::text, h.request_no, h.request_date
  FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'request_no' AS request_no, NULLIF(r.data ->> 'request_date', '')::date AS request_date,
      NULLIF(r.data ->> 'installation_date', '')::date AS installation_date,
      NULLIF(r.data ->> 'procurement_record_id', '')::uuid AS procurement_record_id
    FROM register_records r WHERE r.register_key = 'hlc' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) h
  WHERE (h.request_no IS NOT NULL OR h.request_date IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM (
    SELECT DISTINCT ON (r.entity_id) r.id, r.site_id, r.region_id, r.id AS register_record_id, r.version_no AS record_version,
      r.data ->> 'scope' AS scope, r.data ->> 'delivery' AS delivery, r.data ->> 'pr_no' AS pr_no, NULLIF(r.data ->> 'pr_date', '')::date AS pr_date,
      r.data ->> 'po_wo_no' AS po_wo_no, NULLIF(r.data ->> 'po_wo_date', '')::date AS po_wo_date,
      r.external_party_id AS party_id, NULLIF(r.data ->> 'team_id', '')::uuid AS team_id, r.data ->> 'order_status' AS order_status,
      NULLIF(r.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, r.data ->> 'remark' AS remark, r.custom
    FROM register_records r WHERE r.register_key = 'procurement' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC) p WHERE p.site_id = h.site_id AND p.scope = 'HLC');

-- PENDING (next commits on this branch, before the PR opens):
--   4. site_merge_tables() loses the ten retired tables; data_reset_plan()/data_reset_core() lose the eleven (anchor-checked in-place patch).
--   5. DROP TABLE meeting_actions, meetings, rf_design_records, acquisition_candidates, procurement_records, gecol_records, hlc_records,
--      permit_records, quality_inspections, readiness_handover, as_built_records; prisma models removed; API readers repointed; tests re-seeded.
-- ---------------------------------------------------------------------------------------------------------------------
