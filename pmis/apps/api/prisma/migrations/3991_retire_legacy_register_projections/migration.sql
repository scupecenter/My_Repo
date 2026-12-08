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
--   3. Reader repoint inside SQL: every typed-table branch of the readers (view site_master_values and its readiness branch, v_purchase_requests, and the
--      procurement, gecol, hlc and permit readers of 3d) now reads register_records.
--   4. Lists in step: site_merge_tables() loses the ten retired tables (issues stays until part 2); data_reset_plan() and data_reset_core() lose the
--      eleven names (patched in place, anchor-checked, the 1629 pattern).
--   3f. The F5 same-site snag rule moves to the register layer: reg_validate_catalog_base refuses a Quality record whose data names
--      a snag of another site (same code and message as the 0882 trigger). Patched in place (the 0169 technique).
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

-- p4a_feed_rf (latest 0072): the rf_design_records INSERT goes; the site identity update (Master C:Q) and the Q476 coordinate fill/keep audits are unchanged.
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
  IF fill THEN
    PERFORM public.p4a_audit('site_coordinates_fed', 'site', r.site_id::text, jsonb_build_object('latitude', NULL, 'longitude', NULL),
      jsonb_build_object('latitude', s2.latitude, 'longitude', s2.longitude, 'record_id', r.id),
      'approved RF & Design record version ' || r.version_no || ': the site had no coordinates (Q476)', r.site_id, r.region_id);
  ELSIF new_lat IS NOT NULL AND new_lon IS NOT NULL AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL
        AND (round(new_lat, 6), round(new_lon, 6)) IS DISTINCT FROM (s.latitude, s.longitude) THEN
    PERFORM public.p4a_audit('site_coordinates_kept', 'site', r.site_id::text, jsonb_build_object('latitude', s.latitude, 'longitude', s.longitude),
      jsonb_build_object('latitude', new_lat, 'longitude', new_lon, 'record_id', r.id, 'applied', false),
      'approved RF & Design record version ' || r.version_no || ': the site already has coordinates; they change only through a Change Control proposal (Q476)', r.site_id, r.region_id);
  END IF;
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

CREATE OR REPLACE FUNCTION public.p4a_feed_on_approved_record(p_id uuid, p_key text, p_site uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  CASE p_key
    WHEN 'change_control' THEN PERFORM public.p4a_feed_change(p_id);
    WHEN 'rf_design' THEN IF p_site IS NOT NULL THEN PERFORM public.p4a_feed_rf(p_id); END IF;
    WHEN 'acquisition' THEN IF p_site IS NOT NULL THEN PERFORM public.p4a_feed_acquisition(p_id); END IF;
    WHEN 'issues', 'risks' THEN PERFORM public.p4a_feed_issue_risk(p_id);
    ELSE NULL;
  END CASE;
END $$;
ALTER FUNCTION public.p4a_feed_on_approved_record(uuid, text, uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.p4a_feed_on_approved_record(uuid, text, uuid) FROM PUBLIC;
-- Row-trigger budget: the feed no longer has its own trigger (zz_p4a_feed, 0062); it runs inside the register_records AFTER INSERT OR UPDATE trigger function
-- (patched at the end of section 4b), on the same condition: the state became approved on one of the five registers.
DROP TRIGGER zz_p4a_feed ON public.register_records;
DROP FUNCTION public.p4a_feed_on_approved();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The one SQL reader inside a view: the readiness branch of site_master_values reads the register (0121, Master EW5/FK5). The latest
--    definition (0132) is re-stated with the branch repointed; the column list is unchanged.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW site_master_values WITH (security_invoker = true) AS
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
-- task-backed columns (0121: read from site_master_task_cells; the source is the instance whose value is shown)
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
FROM site_master_task_cells t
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
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date,
      rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date,
      rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status,
      NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
    FROM register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
  WHERE pr.scope IN ('CW', 'Tower Erection', 'Site Adaption')
    AND NOT coalesce(proc_order_cancelled(pr.order_status), false)
    AND coalesce(pr.order_status, '') !~* '^\s*reject'
  ORDER BY pr.site_id, coalesce(pr.po_wo_date, pr.pr_date) NULLS LAST, pr.id
) f
JOIN sites s ON s.id = f.site_id AND s.is_active
CROSS JOIN LATERAL (VALUES (36, site_master_party_name(f.party_id), 'party_id'), (37, site_master_team_name(f.team_id), 'team_id')) AS v(ord, value, field)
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
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'request_date', '')::date AS request_date,
      NULLIF(rgr.data ->> 'power_on_date', '')::date AS power_on_date
    FROM register_records rgr WHERE rgr.register_key = 'gecol' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) g ON g.site_id = s.id
WHERE s.is_active
  AND (s.scope_gecol_power::text IN ('na', 'yes') OR g.site_id IS NOT NULL)
UNION ALL
-- AL CW Access Date: the earliest approved "Access - CW" permit of the site
SELECT p.site_id, 38, min(p.valid_from)::text, 'register'::text, 'permits_hse'::text,
  'register'::text, 'register'::text, (array_agg(p.register_record_id ORDER BY p.valid_from, p.id))[1], 'valid_from'::text
FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'permit_type' AS permit_type, rgr.data ->> 'status' AS status,
      NULLIF(rgr.data ->> 'valid_from', '')::date AS valid_from, NULLIF(rgr.data ->> 'valid_to', '')::date AS valid_to
    FROM register_records rgr WHERE rgr.register_key = 'permits_hse' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) p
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
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'request_no' AS request_no, NULLIF(rgr.data ->> 'request_date', '')::date AS request_date,
      NULLIF(rgr.data ->> 'installation_date', '')::date AS installation_date,
      NULLIF(rgr.data ->> 'procurement_record_id', '')::uuid AS procurement_record_id
    FROM register_records rgr WHERE rgr.register_key = 'hlc' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) h ON h.site_id = s.id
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
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date,
      rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date,
      rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status,
      NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
    FROM register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr WHERE pr.site_id = s.id AND pr.scope IN ('Tower Erection', 'CW')
       AND NOT coalesce(proc_order_cancelled(pr.order_status), false) AND coalesce(pr.order_status, '') <> 'Rejected'
       AND pr.pr_date >= DATE '2020-01-01') AS te_pr,
    (SELECT count(*) FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date,
      rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date,
      rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status,
      NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
    FROM register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr WHERE pr.site_id = s.id AND pr.scope IN ('Site Adaption', 'CW')
       AND NOT coalesce(proc_order_cancelled(pr.order_status), false) AND coalesce(pr.order_status, '') <> 'Rejected'
       AND pr.pr_date >= DATE '2020-01-01') AS sa_pr,
    (SELECT count(*) FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date,
      rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date,
      rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status,
      NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
    FROM register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr WHERE pr.site_id = s.id AND pr.scope IN ('Tower Erection', 'CW')
       AND NOT coalesce(proc_order_cancelled(pr.order_status), false) AND coalesce(pr.order_status, '') <> 'Rejected'
       AND pr.po_wo_date >= DATE '2020-01-01') AS te_po,
    (SELECT count(*) FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date,
      rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date,
      rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status,
      NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
    FROM register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr WHERE pr.site_id = s.id AND pr.scope IN ('Site Adaption', 'CW')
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
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'permit_type' AS permit_type, rgr.data ->> 'status' AS status,
      NULLIF(rgr.data ->> 'valid_from', '')::date AS valid_from, NULLIF(rgr.data ->> 'valid_to', '')::date AS valid_to
    FROM register_records rgr WHERE rgr.register_key = 'permits_hse' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) p
JOIN sites s ON s.id = p.site_id AND s.is_active
WHERE p.permit_type = 'Access - TE' AND p.status = 'Approved' AND p.valid_from IS NOT NULL
GROUP BY p.site_id
UNION ALL
-- 0121: CE Vendor Team: the team of the first order of scope "TE Installation" that is neither cancelled nor rejected (Master!CE5)
SELECT f.site_id, 83, site_master_team_name(f.team_id), 'register'::text, 'procurement'::text,
  'register'::text, 'register'::text, f.register_record_id, 'team_id'::text
FROM (
  SELECT DISTINCT ON (pr.site_id) pr.site_id, pr.team_id, pr.register_record_id
  FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date,
      rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date,
      rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status,
      NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
    FROM register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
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
  FROM site_master_task_cells tc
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
    max(site_master_date(tc.value)) FILTER (WHERE tc.letter = 'DD') AS s,
    max(site_master_date(tc.value)) FILTER (WHERE tc.letter = 'DE') AS e
  FROM site_master_task_cells tc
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
  SELECT DISTINCT ON (tc.site_id) tc.site_id, tc.task_id, site_master_date(tc.value) AS d
  FROM site_master_task_cells tc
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
     ELSE CASE (SELECT count(DISTINCT s2.id) FROM sites s2 JOIN site_master_task_cells e ON e.site_id = s2.id AND e.letter = 'EP'
                WHERE s2.cluster_id = s.cluster_id AND s2.is_active AND site_master_date(e.value) IS NOT NULL)
            WHEN 0 THEN 'No Source' WHEN 1 THEN 'Valid' ELSE 'Multiple Sources' END
   END, 'cluster_id, EP')
) AS v(ord, value, field)
WHERE s.is_active AND v.value IS NOT NULL
UNION ALL
-- 0121: EW HOTO Package Date (the HOTO Package Valid Date: the later of the HOTO Package Actual Date and the Site Access & Keys Handover Date, both
-- valid) and FK Contractual Obligations Closure Date, from the approved Readiness & Handover record of the site (Master!EW5, FK5)
SELECT rr.site_id, v.ord, v.value, 'register'::text, 'readiness_handover'::text,
  'register'::text, 'register'::text, rr.id, v.field
FROM (SELECT DISTINCT ON (entity_id) * FROM public.register_records WHERE register_key = 'readiness_handover' AND state = 'approved' AND is_current AND voided_at IS NULL ORDER BY entity_id, version_no DESC) rr
JOIN sites s ON s.id = rr.site_id AND s.is_active
CROSS JOIN LATERAL (SELECT site_master_date(rr.data ->> 'hoto_package_actual_date') AS h, site_master_date(rr.data ->> 'access_keys_handover_date') AS k) d
CROSS JOIN LATERAL (VALUES
  (153, CASE WHEN d.h BETWEEN DATE '2020-01-01' AND DATE '2035-12-31' AND d.k BETWEEN DATE '2020-01-01' AND DATE '2035-12-31'
             THEN greatest(d.h, d.k)::text END, 'hoto_package_actual_date, access_keys_handover_date'),
  (167, site_master_date(rr.data ->> 'obligations_closure_date')::text, 'obligations_closure_date')
) AS v(ord, value, field)
WHERE v.value IS NOT NULL
UNION ALL
-- 0121: FA / FB CW DLP Start and End (Master!FA5, FB5: BV when valid; plus CWDLPDays) and FF / FG TE DLP Start and End (FF5, FG5: EL when valid;
-- EDATE plus TEDLPMonths)
SELECT b.site_id, v.ord, v.value, 'task'::text, NULL::text,
  'derived'::text, 'task'::text, b.task_id, v.field
FROM (
  SELECT DISTINCT ON (tc.site_id, tc.letter) tc.site_id, tc.letter, tc.task_id, site_master_date(tc.value) AS d
  FROM site_master_task_cells tc
  WHERE tc.letter IN ('BV', 'EL')
  ORDER BY tc.site_id, tc.letter, tc.value DESC NULLS LAST, tc.task_id
) b
CROSS JOIN LATERAL (VALUES
  (CASE b.letter WHEN 'BV' THEN 157 ELSE 162 END, b.d::text, 'actual_date'),
  (CASE b.letter WHEN 'BV' THEN 158 ELSE 163 END,
   CASE b.letter
     WHEN 'BV' THEN (b.d + coalesce((calc_setting('sla.dlp_days.cw', 'null'::jsonb) #>> '{}')::integer, 90))::text
     ELSE (b.d + make_interval(months => coalesce((calc_setting('dlp.months.te', 'null'::jsonb) #>> '{}')::integer, 12)))::date::text
   END,
   CASE b.letter WHEN 'BV' THEN 'actual_date + sla.dlp_days.cw' ELSE 'actual_date + dlp.months.te' END)
) AS v(ord, value, field)
WHERE b.d BETWEEN DATE '2020-01-01' AND DATE '2035-12-31'
UNION ALL
-- 0121: FN / FS Site RFD and FQ / FV Actual Date of the current Dismantle parts (cw, te), the record of FO / FT
SELECT d.site_id, v.ord, v.value, 'register'::text, 'dismantle'::text,
  'register'::text, 'register'::text, d.id, v.field
FROM (
  SELECT DISTINCT ON (rr.site_id, rr.record_type) rr.site_id, rr.record_type, rr.id, rr.data
  FROM register_records rr
  WHERE rr.register_key = 'dismantle' AND rr.is_current AND rr.voided_at IS NULL AND rr.record_type IN ('cw', 'te')
  ORDER BY rr.site_id, rr.record_type, rr.version_no DESC, rr.id
) d
JOIN sites s ON s.id = d.site_id AND s.is_active
CROSS JOIN LATERAL (VALUES
  (CASE d.record_type WHEN 'cw' THEN 170 ELSE 175 END, site_master_date(d.data ->> 'rfd_date')::text, 'rfd_date'),
  (CASE d.record_type WHEN 'cw' THEN 173 ELSE 178 END, site_master_date(d.data ->> 'work_end_date')::text, 'work_end_date')
) AS v(ord, value, field)
WHERE v.value IS NOT NULL
UNION ALL
-- 0121: a site custom field carrying the Master export column of a not-tracked column fills it (field visibility is applied by the API)
SELECT s.id, mc.ord, s.custom ->> fd.code, 'custom_field'::text, NULL::text,
  'custom_field'::text, 'custom_field'::text, fd.id, fd.code
FROM field_definitions fd
JOIN master_columns mc ON mc.letter = fd.master_export_column AND mc.source_kind = 'not_tracked'
CROSS JOIN sites s
WHERE fd.entity_type = 'site' AND fd.is_active AND s.is_active
  AND nullif(btrim(s.custom ->> fd.code), '') IS NOT NULL
UNION ALL
-- 0133: a site custom field chosen as the source of an added column (master_columns.source_field_id) fills it
SELECT s.id, mc.ord, s.custom ->> fd.code, 'custom_field'::text, NULL::text,
  'custom_field'::text, 'custom_field'::text, fd.id, fd.code
FROM master_columns mc
JOIN field_definitions fd ON fd.id = mc.source_field_id
CROSS JOIN sites s
WHERE fd.entity_type = 'site' AND fd.is_active AND s.is_active
  AND nullif(btrim(s.custom ->> fd.code), '') IS NOT NULL
;
-- ---------------------------------------------------------------------------------------------------------------------

-- ---------------------------------------------------------------------------------------------------------------------
-- The projection subqueries below expose the typed row shape exactly: id is the typed row id (the register entity_id,
-- as reg_apply wrote it), register_record_id is the register version row, record_version its business version.
-- 3b. v_purchase_requests (latest 041): the register request list, repointed to the approved register records
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_purchase_requests WITH (security_invoker = true) AS
  SELECT 'procurement'::text AS register_key, p.id AS record_id, p.site_id, p.region_id, p.scope, p.pr_no AS request_no, p.pr_date AS request_date
  FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date,
      rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date,
      rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status,
      NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
    FROM register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) p
  WHERE p.pr_no IS NOT NULL OR p.pr_date IS NOT NULL
  UNION ALL
  SELECT 'gecol'::text, g.id, g.site_id, g.region_id, 'GECOL'::text, g.pr_no, g.request_date
  FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'request_date', '')::date AS request_date,
      NULLIF(rgr.data ->> 'power_on_date', '')::date AS power_on_date
    FROM register_records rgr WHERE rgr.register_key = 'gecol' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) g
  WHERE g.pr_no IS NOT NULL OR g.request_date IS NOT NULL
  UNION ALL
  SELECT 'hlc'::text, h.id, h.site_id, h.region_id, 'HLC'::text, h.request_no, h.request_date
  FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'request_no' AS request_no, NULLIF(rgr.data ->> 'request_date', '')::date AS request_date,
      NULLIF(rgr.data ->> 'installation_date', '')::date AS installation_date,
      NULLIF(rgr.data ->> 'procurement_record_id', '')::uuid AS procurement_record_id
    FROM register_records rgr WHERE rgr.register_key = 'hlc' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) h
  WHERE (h.request_no IS NOT NULL OR h.request_date IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM (
    SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
      rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date,
      rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date,
      rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status,
      NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
    FROM register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) p WHERE p.site_id = h.site_id AND p.scope = 'HLC');


-- ---------------------------------------------------------------------------------------------------------------------
-- 3c. The permit helper chain without the permit_records composite type (the type vanishes with the table): scalar-parameter
-- redefinitions of permit_na_ok / permit_valid_on / permit_start (bodies unchanged otherwise), their two live callers repointed
-- to the approved permits_hse register records (gate_eval latest 0127, register_save_warnings latest 1626), then the old
-- composite-signature helpers and the orphaned permit_default_expiry trigger function dropped. has_expiry keeps the typed
-- table's behaviour: the record's value, else the permit type's default (the 0016 trigger/backfill rule).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.permit_na_ok(p_status text, p_na_reason text, p_na_approved_by text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT lower(coalesce(p_status, '')) = 'n/a' AND btrim(coalesce(p_na_reason, '')) <> '' AND btrim(coalesce(p_na_approved_by, '')) <> ''
$$;

-- Valid on a date (Q62, D36): approved, valid from on or before the date, and, when the permit expires, valid to on or after it.
-- No expiry (has_expiry = false) means permanent. has_expiry NULL (unknown type) counts as expiring if a valid-to exists, else not valid.
CREATE OR REPLACE FUNCTION public.permit_valid_on(p_status text, p_valid_from date, p_valid_to date, p_has_expiry boolean, p_on date) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT lower(coalesce(p_status, '')) = 'approved' AND p_valid_from IS NOT NULL AND p_valid_from <= p_on
     AND CASE WHEN p_has_expiry IS FALSE THEN true
              ELSE p_valid_to IS NOT NULL AND p_valid_to >= p_on END
$$;

-- The date from which an approved permit counts for a gate. A PTW counts from its valid-from date, or from the lift date of an
-- active stop work (Q78: the HSE check results of a PTW are information only). NULL = it does not count.
CREATE OR REPLACE FUNCTION public.permit_start(p_status text, p_valid_from date, p_permit_type text, p_stop_work boolean, p_stop_lifted_date date) RETURNS date
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
BEGIN
  IF lower(coalesce(p_status, '')) <> 'approved' OR p_valid_from IS NULL THEN RETURN NULL; END IF;
  IF NOT public.permit_is_ptw(p_permit_type) THEN RETURN p_valid_from; END IF;
  IF p_stop_work THEN
    IF p_stop_lifted_date IS NULL THEN RETURN NULL; END IF;
    RETURN greatest(p_valid_from, p_stop_lifted_date);
  END IF;
  RETURN p_valid_from;
END $$;

DO $$
BEGIN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.permit_na_ok(text, text, text) TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.permit_valid_on(text, date, date, boolean, date) TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.permit_start(text, date, text, boolean, date) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.permit_na_ok(text, text, text) TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.permit_valid_on(text, date, date, boolean, date) TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.permit_start(text, date, text, boolean, date) TO pmis_app';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION gate_eval(p_site uuid, p_gate text, OUT status text, OUT gate_date date, OUT base_date date, OUT shifted boolean, OUT reasons jsonb)
RETURNS record LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE
  s public.sites%ROWTYPE; g public.phase_gate_rules%ROWTYPE; m record; cond jsonb; g0 date; d date; nd date; i integer; rs jsonb; blocked boolean;
  v2 boolean;
  ptype text; best date; b date; w record; k integer;
BEGIN
  reasons := '[]'::jsonb; shifted := false;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN status := 'na'; RETURN; END IF;
  SELECT * INTO g FROM public.phase_gate_rules WHERE workflow_id = s.workflow_version_id AND link_code = p_gate AND is_active;
  IF NOT FOUND THEN status := 'na'; RETURN; END IF;
  SELECT * INTO m FROM public.ms_resolve(p_site, g.from_code);
  IF m.state = 'na' THEN status := 'na'; RETURN; END IF;
  IF m.state = 'pending' THEN
    status := 'pending';
    reasons := jsonb_build_array(jsonb_build_object('kind', 'predecessor_not_approved', 'ref_code', coalesce(m.stage_code, g.from_code),
      'message', 'The milestone ' || coalesce(m.stage_code, g.from_code) || ' has no date yet.', 'count', NULL));
    RETURN;
  END IF;
  g0 := m.ms_date; base_date := g0; d := g0;
  SELECT wd.version >= 2 INTO v2 FROM public.workflow_definitions wd WHERE wd.id = s.workflow_version_id;
  FOR i IN 1..20 LOOP
    nd := g0; blocked := false; rs := '[]'::jsonb;
    FOR cond IN SELECT * FROM jsonb_array_elements(coalesce(g.conditions, '[]'::jsonb)) LOOP
      ptype := cond ->> 'ref';
      IF cond ->> 'type' = 'permit' THEN
        IF coalesce((cond ->> 'accept_na')::boolean, true)
           AND EXISTS (SELECT 1 FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'permit_type' AS permit_type, NULLIF(rgr.data ->> 'applied_date', '')::date AS applied_date, rgr.data ->> 'status' AS status,
        NULLIF(rgr.data ->> 'valid_from', '')::date AS valid_from, NULLIF(rgr.data ->> 'valid_to', '')::date AS valid_to,
        coalesce(NULLIF(rgr.data ->> 'has_expiry', '')::boolean, (SELECT t.has_expiry FROM public.permit_types t WHERE t.code = rgr.data ->> 'permit_type')) AS has_expiry,
        rgr.data ->> 'na_reason' AS na_reason, rgr.data ->> 'na_approved_by' AS na_approved_by,
        coalesce(NULLIF(rgr.data ->> 'stop_work', '')::boolean, false) AS stop_work, NULLIF(rgr.data ->> 'stop_lifted_date', '')::date AS stop_lifted_date,
        rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'permits_hse' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr WHERE pr.site_id = p_site AND pr.permit_type = ptype AND public.permit_na_ok(pr.status, pr.na_reason, pr.na_approved_by)) THEN
          CONTINUE;
        END IF;
        SELECT min(public.permit_start(pr.status, pr.valid_from, pr.permit_type, pr.stop_work, pr.stop_lifted_date)) INTO best FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'permit_type' AS permit_type, NULLIF(rgr.data ->> 'applied_date', '')::date AS applied_date, rgr.data ->> 'status' AS status,
        NULLIF(rgr.data ->> 'valid_from', '')::date AS valid_from, NULLIF(rgr.data ->> 'valid_to', '')::date AS valid_to,
        coalesce(NULLIF(rgr.data ->> 'has_expiry', '')::boolean, (SELECT t.has_expiry FROM public.permit_types t WHERE t.code = rgr.data ->> 'permit_type')) AS has_expiry,
        rgr.data ->> 'na_reason' AS na_reason, rgr.data ->> 'na_approved_by' AS na_approved_by,
        coalesce(NULLIF(rgr.data ->> 'stop_work', '')::boolean, false) AS stop_work, NULLIF(rgr.data ->> 'stop_lifted_date', '')::date AS stop_lifted_date,
        rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'permits_hse' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
        WHERE pr.site_id = p_site AND pr.permit_type = ptype
          AND public.permit_start(pr.status, pr.valid_from, pr.permit_type, pr.stop_work, pr.stop_lifted_date) IS NOT NULL
          AND public.permit_valid_on(pr.status, pr.valid_from, pr.valid_to, pr.has_expiry,
            greatest(d, public.permit_start(pr.status, pr.valid_from, pr.permit_type, pr.stop_work, pr.stop_lifted_date)));
        IF best IS NULL THEN
          blocked := true;
          rs := rs || jsonb_build_array(jsonb_build_object('kind', 'condition_not_met', 'ref_code', ptype,
            'message', ptype || ' must be approved and valid on the gate date.', 'count', NULL));
        ELSE
          nd := greatest(nd, best);
        END IF;
      ELSIF cond ->> 'type' = 'stop_work_blocks' THEN
        IF EXISTS (SELECT 1 FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'permit_type' AS permit_type, NULLIF(rgr.data ->> 'applied_date', '')::date AS applied_date, rgr.data ->> 'status' AS status,
        NULLIF(rgr.data ->> 'valid_from', '')::date AS valid_from, NULLIF(rgr.data ->> 'valid_to', '')::date AS valid_to,
        coalesce(NULLIF(rgr.data ->> 'has_expiry', '')::boolean, (SELECT t.has_expiry FROM public.permit_types t WHERE t.code = rgr.data ->> 'permit_type')) AS has_expiry,
        rgr.data ->> 'na_reason' AS na_reason, rgr.data ->> 'na_approved_by' AS na_approved_by,
        coalesce(NULLIF(rgr.data ->> 'stop_work', '')::boolean, false) AS stop_work, NULLIF(rgr.data ->> 'stop_lifted_date', '')::date AS stop_lifted_date,
        rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'permits_hse' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr WHERE pr.site_id = p_site AND pr.permit_type = ptype AND pr.stop_work AND pr.stop_lifted_date IS NULL) THEN
          blocked := true;
          rs := rs || jsonb_build_array(jsonb_build_object('kind', 'stop_work', 'ref_code', ptype, 'message', 'Stop work is active on ' || ptype || '.', 'count', NULL));
        END IF;
      ELSIF cond ->> 'type' = 'milestone' THEN
        SELECT * INTO m FROM public.ms_resolve(p_site, ptype);
        IF m.state = 'approved' THEN nd := greatest(nd, m.ms_date);
        ELSIF m.state = 'pending' THEN
          blocked := true;
          rs := rs || jsonb_build_array(jsonb_build_object('kind', 'predecessor_not_approved', 'ref_code', ptype, 'message', 'The milestone ' || ptype || ' has no date yet.', 'count', NULL));
        END IF;
      ELSIF cond ->> 'type' = 'task' THEN
        b := public.sla_task_date(p_site, ptype);
        IF b IS NULL THEN
          blocked := true;
          rs := rs || jsonb_build_array(jsonb_build_object('kind', 'predecessor_not_approved', 'ref_code', ptype, 'message', 'Task ' || ptype || ' is not approved yet.', 'count', NULL));
        ELSE nd := greatest(nd, b); END IF;
      ELSIF cond ->> 'type' = 'date_field' THEN
        -- 0096: a date of the site (a task date, a site date or a date custom field) plus an offset in working days; a date that is not set yet holds the gate.
        IF coalesce((cond ->> 'accept_na')::boolean, false) AND public.wfe_gate_date_na(p_site, ptype) THEN CONTINUE; END IF;
        b := public.wfe_gate_date_value(p_site, ptype);
        IF b IS NULL THEN
          blocked := true;
          rs := rs || jsonb_build_array(jsonb_build_object('kind', 'condition_not_met', 'ref_code', ptype, 'message', 'The date ' || ptype || ' is not set yet.', 'count', NULL));
        ELSE
          nd := greatest(nd, public.cal_add_workdays(b, coalesce((cond ->> 'offset_wd')::integer, 0)));
        END IF;
      ELSE
        blocked := true;
        rs := rs || jsonb_build_array(jsonb_build_object('kind', 'condition_not_met', 'ref_code', ptype, 'message', 'The condition type ' || coalesce(cond ->> 'type', '?') || ' is not supported.', 'count', NULL));
      END IF;
    END LOOP;
    EXIT WHEN nd = d OR v2;
    d := CASE WHEN v2 THEN g0 ELSE nd END;
  END LOOP;
  reasons := rs;
  -- 0127: a gate a historical load approved directly has moved past (an admin override of kind historical_gate_open, revertible) is open whatever its
  -- conditions say; the date is the one its other conditions give (the milestone before it at least); a Change Control suspension below still applies
  -- a stop work in force is never lifted by the historical override (security review of 0127): only the other conditions are
  IF blocked AND EXISTS (SELECT 1 FROM public.site_gate_state x WHERE x.site_id = p_site AND x.gate_code = p_gate AND x.historical_open_override IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(reasons, '[]'::jsonb)) z WHERE z ->> 'kind' = 'stop_work') THEN
    blocked := false; reasons := '[]'::jsonb;
  END IF;
  IF blocked THEN status := 'blocked'; RETURN; END IF;

  -- Change Control (rules.md section 2.3, Q180): the effective-date windows [suspended_from, resumed_on).
  FOR k IN 1..20 LOOP
    SELECT * INTO w FROM public.cc_suspension_windows(p_site, d) x
    WHERE x.suspended_from <= d AND (x.resumed_on IS NULL OR d < x.resumed_on)
    ORDER BY x.suspended_from DESC LIMIT 1;
    EXIT WHEN NOT FOUND;
    IF w.resumed_on IS NULL THEN
      status := 'blocked';
      reasons := reasons || jsonb_build_array(jsonb_build_object('kind', 'suspension', 'ref_code', NULL, 'message', 'The site is suspended since ' || w.suspended_from::text || ' and has no approved resumption.', 'count', NULL));
      RETURN;
    END IF;
    IF v2 THEN EXIT; END IF;
    d := w.resumed_on; shifted := true;
  END LOOP;
  gate_date := d;
  status := 'open';
END $$;

CREATE OR REPLACE FUNCTION register_save_warnings(p_register text, p_site uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  out jsonb := '[]'::jsonb; team uuid; party uuid; scope text; d date; p jsonb; pt record; today date := public.cal_today(); regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  p_data := coalesce(p_data, '{}'::jsonb);
  scope := nullif(btrim(coalesce(p_data ->> 'scope', '')), '');
  regs := public.app_actor_region_filter('permits_hse', 'view');   -- NULL = every region; the permit warning never shows a site the caller cannot see
  IF p_register = 'procurement' THEN
    IF coalesce(p_data ->> 'team_id', '') ~* '^[0-9a-f-]{36}$' THEN team := (p_data ->> 'team_id')::uuid; END IF;
    p := public.team_scope_problem(scope, team);
    IF p IS NOT NULL THEN
      out := out || jsonb_build_array(jsonb_build_object('kind', 'team_scope', 'message', p ->> 'message', 'scope', p -> 'scope', 'specialization', p -> 'specialization'));
    END IF;
    IF team IS NOT NULL THEN SELECT t.party_id INTO party FROM public.external_teams t WHERE t.id = team; END IF;
    IF party IS NULL AND coalesce(p_data ->> 'external_party_id', '') ~* '^[0-9a-f-]{36}$' THEN party := (p_data ->> 'external_party_id')::uuid; END IF;
    IF party IS NOT NULL AND scope IS NOT NULL THEN
      d := coalesce(CASE WHEN coalesce(p_data ->> 'po_wo_date', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN (p_data ->> 'po_wo_date')::date END,
                    CASE WHEN coalesce(p_data ->> 'pr_date', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN (p_data ->> 'pr_date')::date END, today);
      IF public.party_contract_for(party, scope, d) IS NULL THEN
        out := out || jsonb_build_array(jsonb_build_object('kind', 'no_contract', 'scope', scope, 'on', d,
          'message', 'No active contract of this company covers the scope ' || scope || ' on ' || d::text || '.'));
      END IF;
    END IF;
  END IF;
  IF p_site IS NOT NULL AND p_register IN ('procurement', 'dismantle') THEN
    FOR pt IN SELECT r.permit_type, max(r.valid_to) AS last_to
                FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.data ->> 'permit_type' AS permit_type, rgr.data ->> 'status' AS status,
        CASE WHEN rgr.data ->> 'valid_from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (rgr.data ->> 'valid_from')::date END AS valid_from, CASE WHEN rgr.data ->> 'valid_to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (rgr.data ->> 'valid_to')::date END AS valid_to,
        coalesce(CASE WHEN rgr.data ->> 'has_expiry' IN ('true', 'false') THEN (rgr.data ->> 'has_expiry')::boolean END,
                 (SELECT t.has_expiry FROM public.permit_types t WHERE t.code = rgr.data ->> 'permit_type')) AS has_expiry
      FROM public.register_records rgr
      WHERE rgr.register_key = 'permits_hse' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL AND rgr.site_id IS NOT NULL
      ORDER BY rgr.entity_id, rgr.version_no DESC) r
               WHERE r.site_id = p_site AND (regs IS NULL OR r.region_id = ANY(regs)) AND lower(coalesce(r.status, '')) = 'approved' AND r.has_expiry IS TRUE AND r.valid_to IS NOT NULL
               GROUP BY r.permit_type
              HAVING NOT bool_or(r.valid_from IS NOT NULL AND r.valid_from <= today AND r.valid_to >= today) AND max(r.valid_to) < today
               ORDER BY r.permit_type LOOP
      out := out || jsonb_build_array(jsonb_build_object('kind', 'permit_expired', 'permit_type', pt.permit_type, 'on', pt.last_to,
        'message', 'The ' || pt.permit_type || ' permit of this site ended on ' || pt.last_to::text || ' and no other one is valid today.'));
    END LOOP;
  END IF;
  RETURN jsonb_build_object('warnings', out);
END $$;

-- the old composite-signature helpers and the orphaned default-expiry trigger go with the table they typed
DROP FUNCTION public.permit_na_ok(public.permit_records);
DROP FUNCTION public.permit_valid_on(public.permit_records, date);
DROP FUNCTION public.permit_start(public.permit_records);
DROP TRIGGER permit_records_default_expiry ON public.permit_records;
DROP FUNCTION public.permit_default_expiry();


-- ---------------------------------------------------------------------------------------------------------------------
-- 3d. The remaining procurement / gecol / hlc / permit readers repointed to the approved register records (same projection
-- rules as reg_apply 0018/0041, latest approved version per entity): reg_hlc_pr (0041), sla_task_close (0073 SLA end refs
-- gecol.installation_finish, hlc.installation_date, hlc.in_service_date) and p4b_order_problems (0060, with its stop-work
-- permit probe).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reg_hlc_pr(p_site uuid) RETURNS TABLE (record_id uuid, pr_no text, pr_date date, hlc_approval_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.register_record_id, p.pr_no, p.pr_date, p.hlc_approval_date FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date, rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date, rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status, NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) p
  WHERE p.site_id = p_site AND p.scope = 'HLC'
  ORDER BY (p.hlc_approval_date IS NULL), p.hlc_approval_date DESC, p.pr_date DESC NULLS LAST, p.id
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION sla_task_close(p_task uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; r public.sla_rules%ROWTYPE; e date; el integer;
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN; END IF;
  IF t.state IN ('na', 'skipped') THEN
    -- 0074: only when something is left to clear (the fast applicability of a new site clears it in the same statement as the N/A)
    UPDATE public.task_instances SET due_date = NULL, sla_target_date = NULL, sla_start_date = NULL, sla_end_date = NULL, sla_elapsed_wd = NULL
    WHERE id = p_task AND (due_date IS NOT NULL OR sla_target_date IS NOT NULL OR sla_start_date IS NOT NULL OR sla_end_date IS NOT NULL OR sla_elapsed_wd IS NOT NULL);
    RETURN;
  END IF;
  IF t.sla_start_date IS NULL OR t.sla_rule_id IS NULL THEN RETURN; END IF;
  SELECT * INTO r FROM public.sla_rules WHERE id = t.sla_rule_id;
  e := CASE r.end_ref
         WHEN 'gecol.installation_finish' THEN coalesce((SELECT g.installation_finish FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'pr_no' AS pr_no, rgr.data ->> 'contractor' AS contractor, NULLIF(rgr.data ->> 'request_date', '')::date AS request_date, NULLIF(rgr.data ->> 'survey_date', '')::date AS survey_date, NULLIF(rgr.data ->> 'layout_received', '')::date AS layout_received, NULLIF(rgr.data ->> 'layout_approved', '')::date AS layout_approved, NULLIF(rgr.data ->> 'notice_date', '')::date AS notice_date, NULLIF(rgr.data ->> 'mos_date', '')::date AS mos_date, NULLIF(rgr.data ->> 'installation_finish', '')::date AS installation_finish, NULLIF(rgr.data ->> 'aat_acceptance_date', '')::date AS aat_acceptance_date, NULLIF(rgr.data ->> 'docs_approval_date', '')::date AS docs_approval_date, rgr.data ->> 'meter_no' AS meter_no, NULLIF(rgr.data ->> 'power_on_date', '')::date AS power_on_date, NULLIF(rgr.data ->> 'billing_conversion_date', '')::date AS billing_conversion_date, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'gecol' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) g WHERE g.site_id = t.site_id), t.actual_date, t.approved_date)
         WHEN 'hlc.installation_date' THEN coalesce((SELECT h.installation_date FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'request_no' AS request_no, NULLIF(rgr.data ->> 'request_date', '')::date AS request_date, rgr.data ->> 'fiber_uplink' AS fiber_uplink, rgr.data ->> 'fiber_status' AS fiber_status, rgr.data ->> 'internal_fiber_team' AS internal_fiber_team, NULLIF(rgr.data ->> 'installation_date', '')::date AS installation_date, NULLIF(rgr.data ->> 'tx_link_tested_date', '')::date AS tx_link_tested_date, NULLIF(rgr.data ->> 'link_received_date', '')::date AS link_received_date, NULLIF(rgr.data ->> 'in_service_date', '')::date AS in_service_date, NULLIF(rgr.data ->> 'procurement_record_id', '')::uuid AS procurement_record_id, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'hlc' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) h WHERE h.site_id = t.site_id), t.actual_date, t.approved_date)
         WHEN 'hlc.in_service_date' THEN coalesce((SELECT h.in_service_date FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'request_no' AS request_no, NULLIF(rgr.data ->> 'request_date', '')::date AS request_date, rgr.data ->> 'fiber_uplink' AS fiber_uplink, rgr.data ->> 'fiber_status' AS fiber_status, rgr.data ->> 'internal_fiber_team' AS internal_fiber_team, NULLIF(rgr.data ->> 'installation_date', '')::date AS installation_date, NULLIF(rgr.data ->> 'tx_link_tested_date', '')::date AS tx_link_tested_date, NULLIF(rgr.data ->> 'link_received_date', '')::date AS link_received_date, NULLIF(rgr.data ->> 'in_service_date', '')::date AS in_service_date, NULLIF(rgr.data ->> 'procurement_record_id', '')::uuid AS procurement_record_id, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'hlc' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) h WHERE h.site_id = t.site_id), t.actual_date, t.approved_date)
         WHEN 'task.layout_submitted_date' THEN public.task_value_date(t.values, 'layout_submitted_date')
         ELSE coalesce(t.actual_date, t.approved_date) END;
  el := public.cal_workdays_between(t.sla_start_date, e, r.calendar_id);
  UPDATE public.task_instances SET sla_end_date = e, sla_elapsed_wd = el WHERE id = p_task;
  IF el < 0 THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
    VALUES ('sla_negative_duration', 'task', p_task::text, t.site_id, t.region_id,
            jsonb_build_object('sla_start_date', t.sla_start_date, 'sla_end_date', e),
            jsonb_build_object('sla_elapsed_wd', el), 'data quality: the actual date is before the SLA start (Q82)', public.app_actor());
    PERFORM public.calc_alert(p_task, 'sla_negative_duration', 'SLA duration is negative',
      public.wf_label(p_task) || ': the actual date ' || e::text || ' is before the SLA start ' || t.sla_start_date::text || ' (' || el::text || ' working days). Please review the dates.');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION p4b_order_problems(p_on date) RETURNS TABLE (record_id uuid, entity_id uuid, site_id uuid, region_id integer, scope text, delivery text,
  team_id uuid, party_id uuid, order_status text, problems jsonb, checked_version integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg public.contractor_rules%ROWTYPE; o record; probs jsonb; p jsonb; t record; cpart uuid;
BEGIN
  SELECT * INTO cfg FROM public.contractor_rules WHERE id;
  FOR o IN
    SELECT pr.id AS eid, pr.register_record_id AS rid, pr.site_id AS sid, pr.region_id AS reg, pr.scope AS sc, pr.delivery AS dl, pr.team_id AS tid, pr.party_id AS pid,
           pr.order_status AS os, pr.po_wo_no AS po
    FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date, rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date, rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status, NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
    WHERE NOT EXISTS (SELECT 1 FROM unnest(cfg.closed_order_statuses) x WHERE public.p4b_norm(x) = public.p4b_norm(pr.order_status))
    ORDER BY pr.site_id, pr.id
  LOOP
    probs := '[]'::jsonb;
    IF o.tid IS NOT NULL THEN
      SELECT et.name, et.is_active AS t_active, et.safety_cert_expiry, et.team_type, ep.id AS party, ep.name AS pname, ep.is_active AS p_active
        INTO t FROM public.external_teams et JOIN public.external_parties ep ON ep.id = et.party_id WHERE et.id = o.tid;
      p := public.team_scope_problem(o.sc, o.tid);
      IF p IS NOT NULL THEN probs := probs || jsonb_build_object('code', 'specialization_mismatch', 'severity', 'eligibility', 'message', p ->> 'message'); END IF;
      IF NOT t.t_active THEN probs := probs || jsonb_build_object('code', 'team_inactive', 'severity', 'eligibility', 'message', 'The team ' || t.name || ' is inactive.'); END IF;
      IF NOT t.p_active THEN probs := probs || jsonb_build_object('code', 'party_inactive', 'severity', 'eligibility', 'message', 'The contractor ' || t.pname || ' is inactive.'); END IF;
      IF NOT (o.sc = ANY (cfg.cw_delivery_scopes) AND o.dl = 'In-House') AND public.party_contract_for(t.party, o.sc, p_on) IS NULL THEN
        probs := probs || jsonb_build_object('code', 'no_active_contract', 'severity', 'eligibility', 'message', 'The contractor ' || t.pname || ' has no active contract covering ' || o.sc || ' today.');
      END IF;
      IF t.safety_cert_expiry IS NOT NULL AND t.safety_cert_expiry < p_on THEN
        probs := probs || jsonb_build_object('code', 'safety_cert_expired', 'severity', 'info', 'message', 'The safety certificate of the team expired on ' || t.safety_cert_expiry::text || ' (information only).');
      END IF;
      cpart := t.party;
    ELSE cpart := NULL; END IF;
    IF o.sc = ANY (cfg.cw_delivery_scopes) AND o.dl = 'Outsourced' AND o.po IS NOT NULL AND o.pid IS NOT NULL AND o.pid IS DISTINCT FROM cpart
       AND public.party_contract_for(o.pid, o.sc, p_on) IS NULL THEN
      probs := probs || jsonb_build_object('code', 'no_active_contract', 'severity', 'eligibility', 'message', 'The contractor of the order has no active contract covering ' || o.sc || ' today.');
    END IF;
    IF EXISTS (SELECT 1 FROM (
        SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id,
          coalesce(NULLIF(rgr.data ->> 'stop_work', '')::boolean, false) AS stop_work, NULLIF(rgr.data ->> 'stop_lifted_date', '')::date AS stop_lifted_date
        FROM public.register_records rgr WHERE rgr.register_key = 'permits_hse' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pm WHERE pm.site_id = o.sid AND pm.stop_work AND (pm.stop_lifted_date IS NULL OR pm.stop_lifted_date > p_on)) THEN
      probs := probs || jsonb_build_object('code', 'stop_work', 'severity', 'eligibility', 'message', 'A Stop Work is active on the site (Permits & HSE).');
    END IF;
    IF jsonb_array_length(probs) > 0 THEN
      record_id := o.rid; entity_id := o.eid; site_id := o.sid; region_id := o.reg; scope := o.sc; delivery := o.dl; team_id := o.tid; party_id := o.pid; order_status := o.os;
      problems := probs;
      checked_version := (SELECT c.match_version FROM public.team_scope_checks c WHERE c.record_id = o.rid);
      RETURN NEXT;
    END IF;
  END LOOP;
END $$;


-- ---------------------------------------------------------------------------------------------------------------------
-- 3e. lib_cw_form_data (0711: contractor / PO-WO / PAC team reads, the ground-ohm quality read), plan_freeze_report (0874:
-- the column AJ contractor lateral) repointed; the orphaned quality_snag_site_report diagnostic (0882, no caller anywhere)
-- dropped. quality_snag_site_guard drops in section 5 with its trigger's table.
-- ---------------------------------------------------------------------------------------------------------------------
DROP FUNCTION public.quality_snag_site_report();

CREATE OR REPLACE FUNCTION lib_cw_form_data(p_template uuid, p_site uuid, p_task uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  fk text := public.lib_cw_form_kind(p_template);
  s public.sites%ROWTYPE; rg public.regions%ROWTYPE;
  gen date := public.doc_today();
  tz text := public.calc_setting('calc.timezone', '"Africa/Tripoli"'::jsonb) #>> '{}';
  mv uuid; mrec jsonb; reason text; party uuid; cname text; cteam text; cspec text; ttype text;
  sig jsonb; lines jsonb; boq jsonb; pac jsonb; site_x jsonb := '{}'::jsonb; out jsonb := '{}'::jsonb;
  dlpm int; dlp_expiry date; closed_n int; open_n int; cw_start text; cw_finish text; actual_d date; planned_d date;
BEGIN
  IF fk IS NULL THEN RETURN '{}'::jsonb; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  SELECT * INTO rg FROM public.regions WHERE id = s.region_id;
  sig := public.lib_cw_signatories(p_task, gen);

  -- the contractor: the party of the site's latest CW procurement row, else the party of the task
  SELECT pr.party_id INTO party FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date, rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date, rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status, NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
   WHERE pr.site_id = p_site AND pr.scope = 'CW' AND pr.party_id IS NOT NULL
   ORDER BY pr.po_wo_date DESC NULLS LAST, pr.id DESC LIMIT 1;
  IF party IS NULL AND p_task IS NOT NULL THEN
    SELECT ti.external_party_id INTO party FROM public.task_instances ti WHERE ti.id = p_task;
  END IF;
  cname := coalesce((SELECT ep.name FROM public.external_parties ep WHERE ep.id = party), '');

  -- the site fields every CW form prints (the PO/WO of the latest CW order, the region flag under its printed key, coordinates to 6 decimals)
  site_x := jsonb_build_object(
    'po_wo', coalesce((SELECT pr.po_wo_no FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date, rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date, rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status, NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
                       WHERE pr.site_id = p_site AND pr.scope = 'CW' AND pr.po_wo_no IS NOT NULL AND btrim(pr.po_wo_no) <> ''
                       ORDER BY pr.po_wo_date DESC NULLS LAST, pr.id DESC LIMIT 1), ''),
    'region_is', jsonb_build_object(CASE rg.code WHEN 'TRIPOLI' THEN 'Tripoli' WHEN 'MIDDLE' THEN 'Middle' WHEN 'ZAWIA' THEN 'Zawia'
                                                 WHEN 'WM' THEN 'WM' WHEN 'SEBHA' THEN 'Sebha' WHEN 'BENGHAZI' THEN 'Benghazi' WHEN 'GM' THEN 'GM'
                                                 ELSE initcap(lower(rg.code)) END, true),
    'latitude', coalesce(to_char(s.latitude, 'FM99990.000000'), ''),
    'longitude', coalesce(to_char(s.longitude, 'FM99990.000000'), ''));
  out := jsonb_build_object('site', site_x, 'contractor', jsonb_build_object('name', cname));

  IF fk IN ('dn', 'rn') THEN
    mv := public.lib_cw_movement_id(p_site, 'cw_' || fk);
    lines := public.lib_cw_movement_lines(mv);
    SELECT rr.data INTO mrec FROM public.wh_movements m JOIN public.register_records rr ON rr.id = m.record_id WHERE m.id = mv;
    out := out || jsonb_build_object(
      'warehouse', jsonb_build_object('name', public.calc_setting('warehouse.central_name', '"Central Warehouse"'::jsonb) #>> '{}'),
      'lines', lines,
      'blank_rows', public.lib_cw_blank_rows(upper(fk), jsonb_array_length(lines)),
      'signatories', sig);
    IF fk = 'dn' THEN
      out := out || jsonb_build_object('doc', jsonb_build_object('dispatch_date', coalesce(
        CASE WHEN coalesce(mrec ->> 'doc_date', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN mrec ->> 'doc_date' END,
        (SELECT to_char(coalesce(m.posted_at, m.created_at) AT TIME ZONE tz, 'YYYY-MM-DD') FROM public.wh_movements m WHERE m.id = mv), '')));
    ELSE
      reason := coalesce(mrec ->> 'reason', '');
      out := out || jsonb_build_object(
        'rn', jsonb_build_object(
          'reason_is', jsonb_build_object('faulty', reason = 'Faulty or Damaged', 'relocation', reason = 'Relocation',
                                          'cancellation', reason = 'Cancellation', 'other', reason = 'Other'),
          'reason_other', CASE WHEN reason = 'Other' THEN coalesce(mrec ->> 'remark', '') ELSE '' END),
        'dismantle', jsonb_build_object(
          'date', coalesce((SELECT to_char(ti.actual_date, 'YYYY-MM-DD') FROM public.task_instances ti
                            JOIN public.task_definitions td ON td.id = ti.task_def_id
                            WHERE ti.site_id = p_site AND td.code = 'E2' AND ti.actual_date IS NOT NULL
                            ORDER BY ti.id DESC LIMIT 1), ''),
          'po_wo', coalesce((SELECT pr.po_wo_no FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date, rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date, rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status, NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
                             WHERE pr.site_id = p_site AND pr.scope = 'CW' AND pr.po_wo_no IS NOT NULL AND btrim(pr.po_wo_no) <> ''
                               AND (pr.remark ILIKE '%dismantl%' OR pr.delivery ILIKE '%dismantl%' OR pr.order_status ILIKE '%dismantl%')
                             ORDER BY pr.po_wo_date DESC NULLS LAST, pr.id DESC LIMIT 1), '')));
    END IF;

  ELSIF fk = 'pac' THEN
    dlpm := coalesce((public.calc_setting('dlp.months.cw', 'null'::jsonb) #>> '{}')::integer, 3);
    dlp_expiry := (gen + make_interval(months => dlpm))::date;
    SELECT count(*) INTO closed_n FROM public.snags sg WHERE sg.site_id = p_site AND sg.scope = 'CW' AND sg.status = 'closed';
    SELECT et.name, coalesce(et.specialization, et.team_type, '') INTO cteam, cspec
      FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date, rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date, rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status, NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr JOIN public.external_teams et ON et.id = pr.team_id
      WHERE pr.site_id = p_site AND pr.scope = 'CW'
      ORDER BY pr.po_wo_date DESC NULLS LAST, pr.id DESC LIMIT 1;
    SELECT to_char(min(ti.actual_start), 'YYYY-MM-DD') INTO cw_start
      FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id
      WHERE ti.site_id = p_site AND td.code ~ '^B[0-9]' AND ti.actual_start IS NOT NULL;
    SELECT ti.actual_date, ti.planned_date INTO actual_d, planned_d
      FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id
      WHERE ti.site_id = p_site AND td.code = 'B13' ORDER BY ti.id DESC LIMIT 1;
    cw_finish := to_char(actual_d, 'YYYY-MM-DD');
    ttype := upper(regexp_replace(coalesce(s.tower_type, ''), '[^A-Za-z0-9]+', '_', 'g'));
    boq := public.lib_cw_boq(p_site);
    out := out || jsonb_build_object(
      'pac', jsonb_build_object(
        'statement_is', jsonb_build_object('accepted', closed_n = 0, 'with_snags', closed_n > 0, 'not_accepted', false),
        'dlp_start', to_char(gen, 'YYYY-MM-DD'), 'dlp_expiry', to_char(dlp_expiry, 'YYYY-MM-DD'),
        'dlp_duration', dlpm::text || ' months', 'final_remarks', ''),
      'checks', jsonb_build_object('ground_ohm', coalesce((
        SELECT qi.result FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'record_code' AS record_code, rgr.data ->> 'stage' AS stage, rgr.data ->> 'activity' AS activity, rgr.data ->> 'point_type' AS point_type, rgr.data ->> 'description' AS description, rgr.data ->> 'severity' AS severity, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, NULLIF(rgr.data ->> 'raised_date', '')::date AS raised_date, NULLIF(rgr.data ->> 'target_date', '')::date AS target_date, rgr.data ->> 'result' AS result, NULLIF(rgr.data ->> 'closed_date', '')::date AS closed_date, rgr.data ->> 'approved_by' AS approved_by, rgr.data ->> 'root_cause' AS root_cause, rgr.data ->> 'linked_record' AS linked_record, rgr.data ->> 'na_reason' AS na_reason, rgr.data ->> 'na_approved_by' AS na_approved_by, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'quality' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) qi
        WHERE qi.site_id = p_site AND qi.result IS NOT NULL AND btrim(qi.result) <> ''
          AND (qi.point_type ILIKE '%ground%' OR qi.activity ILIKE '%ground%' OR qi.description ILIKE '%ground%')
        ORDER BY qi.raised_date DESC NULLS LAST, qi.id DESC LIMIT 1), '')),
      'snags', public.lib_cw_snags(p_site),
      'boq', boq,
      'blank_rows', public.lib_cw_blank_rows('PAC', jsonb_array_length(boq)),
      'signatories', sig || jsonb_build_object('contractor',
        jsonb_build_object('name', coalesce(cteam, ''), 'position', coalesce(cspec, ''), 'date', to_char(gen, 'YYYY-MM-DD'))));
    out := jsonb_set(out, '{site}', (out -> 'site') || jsonb_build_object(
      'cw_start_date', coalesce(cw_start, ''), 'cw_finish_date', coalesce(cw_finish, ''),
      'sow_is', jsonb_build_object(
        'erection', s.scope_tower_erection = 'yes' AND s.scope_site_adaption <> 'yes',
        'adaption', s.scope_site_adaption = 'yes' AND s.scope_tower_erection <> 'yes',
        'both', s.scope_tower_erection = 'yes' AND s.scope_site_adaption = 'yes'),
      'tower_is', jsonb_build_object(CASE WHEN ttype ~ 'GF.*SST' OR ttype ~ 'SST.*GF' THEN 'GF_SST'
                                          WHEN ttype ~ 'GMT' THEN 'RT_GMT'
                                          WHEN ttype ~ 'POLE' THEN 'RT_Pole' ELSE 'Other' END, true),
      'schedule_is', jsonb_build_object(
        'ahead', actual_d IS NOT NULL AND planned_d IS NOT NULL AND actual_d < planned_d,
        'behind', actual_d IS NOT NULL AND planned_d IS NOT NULL AND actual_d > planned_d,
        'on', actual_d IS NOT NULL AND planned_d IS NOT NULL AND actual_d = planned_d)));

  ELSIF fk = 'fac' THEN
    pac := public.lib_cw_pac_ref(p_site);
    open_n := public.lib_cw_open_snags(p_site);
    dlp_expiry := nullif(pac ->> 'dlp_expiry', '')::date;
    out := out || jsonb_build_object(
      'pac', coalesce(pac, jsonb_build_object('ref_no', '', 'date', '', 'dlp_start', '', 'dlp_expiry', '')),
      'fac', jsonb_build_object(
        'recommendation_is', jsonb_build_object(
          'recommended', dlp_expiry IS NOT NULL AND dlp_expiry <= gen AND open_n = 0,
          'not_recommended', NOT (dlp_expiry IS NOT NULL AND dlp_expiry <= gen AND open_n = 0)),
        -- the decision is signed by hand on the printed form (bindings.md), so both boxes stay unticked
        'decision_is', jsonb_build_object('granted', false, 'withheld', false)),
      'signatories', sig);

  ELSIF fk = 'snag_list' THEN
    out := out || jsonb_build_object('snags', public.lib_cw_snags(p_site), 'signatories', sig);
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.plan_freeze_report(p_id uuid, p_region integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; f public.plan_freezes%ROWTYPE; today date := public.cal_today(); res jsonb;
BEGIN
  regs := public.plan_freeze_scope(false);
  SELECT * INTO f FROM public.plan_freezes WHERE id = p_id AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  WITH _pfr AS MATERIALIZED (
    SELECT r.site_id, r.region_id, r.milestone_code AS code, r.baseline_date AS base, act.d AS actual, ctr.name AS contractor
      FROM public.plan_freeze_rows r
      LEFT JOIN LATERAL (
        SELECT min(coalesce(t.actual_date, t.approved_date)) AS d
          FROM public.sites s
          JOIN public.stage_definitions sd ON sd.workflow_id = s.workflow_version_id AND sd.code = r.milestone_code
          JOIN public.task_definitions td ON td.stage_id = sd.id AND td.is_milestone_task
          JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id AND t.state = 'approved'
         WHERE s.id = r.site_id) act ON true
      LEFT JOIN LATERAL (
        -- N-102: Site Master column AJ "Contractor Name" (the 0107/0119 rule, read on the source tables): the party of the
        -- site's first order of a CW scope, the order neither cancelled nor rejected, the register version not voided.
        SELECT ep.name
          FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.id AS register_record_id, rgr.version_no AS record_version,
        rgr.data ->> 'scope' AS scope, rgr.data ->> 'delivery' AS delivery, rgr.data ->> 'pr_no' AS pr_no, NULLIF(rgr.data ->> 'pr_date', '')::date AS pr_date, rgr.data ->> 'po_wo_no' AS po_wo_no, NULLIF(rgr.data ->> 'po_wo_date', '')::date AS po_wo_date, rgr.external_party_id AS party_id, NULLIF(rgr.data ->> 'team_id', '')::uuid AS team_id, rgr.data ->> 'order_status' AS order_status, NULLIF(rgr.data ->> 'hlc_approval_date', '')::date AS hlc_approval_date, rgr.data ->> 'remark' AS remark, rgr.custom
      FROM public.register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
          JOIN public.external_parties ep ON ep.id = pr.party_id
         WHERE pr.site_id = r.site_id
           AND pr.scope IN ('CW', 'Tower Erection', 'Site Adaption')
           AND NOT coalesce(public.proc_order_cancelled(pr.order_status), false)
           AND coalesce(pr.order_status, '') !~* '^\s*reject'
         ORDER BY coalesce(pr.po_wo_date, pr.pr_date) NULLS LAST, pr.id
         LIMIT 1) ctr ON true
     WHERE r.freeze_id = p_id AND (regs IS NULL OR r.region_id = ANY (regs)) AND (p_region IS NULL OR r.region_id = p_region))
  SELECT jsonb_build_object(
    'freeze', jsonb_build_object('id', f.id, 'label', f.label, 'note', f.note, 'frozen_at', f.frozen_at),
    'as_of', today,
    'contractor_source', jsonb_build_object('field', 'Site Master column AJ (Contractor Name): the party of the first active CW order of the site',
                 'source', 'register_records (register_key procurement, latest approved) + external_parties, the 0107/0119 rule of column AJ'),
    'totals', (SELECT jsonb_build_object('rows', count(*), 'done', count(*) FILTER (WHERE actual IS NOT NULL),
                 'done_late', count(*) FILTER (WHERE actual > base), 'open_overdue', count(*) FILTER (WHERE actual IS NULL AND base < today),
                 'avg_days', round(avg(actual - base) FILTER (WHERE actual IS NOT NULL), 1)) FROM _pfr),
    'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code,
                 'name_en', (SELECT sd.name_en FROM public.stage_definitions sd WHERE sd.code = p.code AND sd.is_active ORDER BY sd.workflow_id LIMIT 1),
                 'name_ar', (SELECT sd.name_ar FROM public.stage_definitions sd WHERE sd.code = p.code AND sd.is_active ORDER BY sd.workflow_id LIMIT 1),
                 'rows', p.n, 'done', p.done, 'done_late', p.late, 'open_overdue', p.overdue, 'avg_days', p.avg_d, 'worst_days', p.worst) ORDER BY p.code)
               FROM (SELECT code, count(*) AS n, count(*) FILTER (WHERE actual IS NOT NULL) AS done, count(*) FILTER (WHERE actual > base) AS late,
                            count(*) FILTER (WHERE actual IS NULL AND base < today) AS overdue,
                            round(avg(actual - base) FILTER (WHERE actual IS NOT NULL), 1) AS avg_d, max(actual - base) AS worst FROM _pfr GROUP BY code) p), '[]'::jsonb),
    'regions', coalesce((SELECT jsonb_agg(jsonb_build_object('region_id', q.region_id, 'rows', q.n, 'done', q.done, 'done_late', q.late, 'open_overdue', q.overdue, 'avg_days', q.avg_d) ORDER BY q.region_id)
               FROM (SELECT region_id, count(*) AS n, count(*) FILTER (WHERE actual IS NOT NULL) AS done, count(*) FILTER (WHERE actual > base) AS late,
                            count(*) FILTER (WHERE actual IS NULL AND base < today) AS overdue, round(avg(actual - base) FILTER (WHERE actual IS NOT NULL), 1) AS avg_d
                       FROM _pfr GROUP BY region_id) q), '[]'::jsonb),
    'contractors', coalesce((SELECT jsonb_agg(jsonb_build_object('contractor', c.name, 'rows', c.n, 'done', c.done, 'done_late', c.late,
                 'open_overdue', c.overdue, 'avg_days', c.avg_d, 'worst_days', c.worst) ORDER BY c.name NULLS LAST)
               FROM (SELECT contractor AS name, count(*) AS n, count(*) FILTER (WHERE actual IS NOT NULL) AS done, count(*) FILTER (WHERE actual > base) AS late,
                            count(*) FILTER (WHERE actual IS NULL AND base < today) AS overdue,
                            round(avg(actual - base) FILTER (WHERE actual IS NOT NULL), 1) AS avg_d, max(actual - base) AS worst FROM _pfr GROUP BY contractor) c), '[]'::jsonb),
    'worst', coalesce((SELECT jsonb_agg(jsonb_build_object('site_id', w.site_id, 'site_code', w.site_code, 'region_id', w.region_id, 'code', w.code, 'base', w.base,
                 'actual', w.actual, 'days', w.days, 'open', w.actual IS NULL) ORDER BY w.days DESC, w.site_code, w.code)
               FROM (SELECT x.site_id, s.site_code, x.region_id, x.code, x.base, x.actual, (coalesce(x.actual, today) - x.base) AS days
                       FROM _pfr x JOIN public.sites s ON s.id = x.site_id WHERE coalesce(x.actual, today) > x.base
                      ORDER BY (coalesce(x.actual, today) - x.base) DESC, s.site_code, x.code LIMIT 50) w), '[]'::jsonb)) INTO res;
  RETURN res;
END $$;


-- ---------------------------------------------------------------------------------------------------------------------
-- 4. field_table (0006): the custom-field home of the nine register entity types moves to register_records (their values
-- live in register_records.custom since 0018). site_merge_tables (0822) without the retired projections. data_reset_plan
-- (0150) and data_reset_core (0151) drop the 11 retired names from their delete lists, in place with the anchor hit-count
-- check; the patch aborts loudly when the live body does not hold the expected text exactly once.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION field_table(e "FieldEntityType") RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE e::text
    WHEN 'site' THEN 'sites' WHEN 'milestone' THEN 'stage_definitions' WHEN 'gate' THEN 'phase_gate_rules' WHEN 'task_instance' THEN 'task_instances' WHEN 'rf_design' THEN 'register_records'
    WHEN 'acquisition' THEN 'register_records' WHEN 'procurement' THEN 'register_records'
    WHEN 'gecol' THEN 'register_records' WHEN 'hlc' THEN 'register_records' WHEN 'permit' THEN 'register_records'
    WHEN 'warehouse_item' THEN 'warehouse_items' WHEN 'warehouse_serial' THEN 'warehouse_serials'
    WHEN 'quality' THEN 'register_records' WHEN 'issue' THEN 'issues' WHEN 'risk' THEN 'risks'
    WHEN 'change_request' THEN 'change_requests' WHEN 'readiness' THEN 'register_records'
    WHEN 'as_built' THEN 'register_records' WHEN 'meeting' THEN 'register_records' WHEN 'external_party' THEN 'external_parties'
  END
$$;

CREATE OR REPLACE FUNCTION site_merge_tables() RETURNS TABLE (tbl text, one_per_site boolean)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES ('register_records', false), ('issues', false),
    ('snags', false), ('change_requests', false), ('warehouse_serials', false), ('document_slots', false)) v(tbl, one_per_site)
$$;

DO $$
DECLARE def text; new_def text; old text; new text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  old := $a$    ('rf_design_records', 'delete', 'rf_design', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''rf_design''] ELSE ''{}''::text[] END)'), ('acquisition_candidates', 'delete', 'acquisition', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''acquisition''] ELSE ''{}''::text[] END)'),
    ('procurement_records', 'delete', 'procurement', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''procurement''] ELSE ''{}''::text[] END)'), ('assignment_readiness', 'delete', 'procurement', 'coalesce((SELECT x.parts FROM pg_temp.reset_ent x WHERE x.entity_id = t.procurement_entity_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''procurement''] ELSE ''{}''::text[] END)'),
    ('gecol_records', 'delete', 'gecol', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''gecol''] ELSE ''{}''::text[] END)'),
    ('hlc_records', 'delete', 'hlc', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''hlc''] ELSE ''{}''::text[] END)'), ('hlc_legacy_migrations', 'delete', 'hlc', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.hlc_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''hlc''] ELSE ''{}''::text[] END)'),
    ('hlc_pr_links', 'delete', '*', 'coalesce((SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.hlc_record_id), ARRAY[''hlc'']) || CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''procurement''] ELSE coalesce((SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.procurement_entity_id), ''{}''::text[]) END'),
    ('permit_records', 'delete', 'permits', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''permits''] ELSE ''{}''::text[] END)'),
    ('quality_inspections', 'delete', 'quality', 'ARRAY[''quality'']'), ('snags', 'delete', 'quality', 'ARRAY[''quality'']'),
    ('snag_photos', 'delete', 'quality', 'ARRAY[''quality'']'), ('snag_level_voters', 'delete', 'quality', 'ARRAY[''quality'']'),
    ('issues', 'delete', 'issues', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''issues''] ELSE ''{}''::text[] END)'), ('risks', 'delete', 'risks', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''risks''] ELSE ''{}''::text[] END)'),
    ('readiness_handover', 'delete', 'readiness', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''readiness''] ELSE ''{}''::text[] END)'), ('as_built_records', 'delete', 'as_built', 'ARRAY[''as_built'']'),
    ('meetings', 'delete', 'meetings', 'ARRAY[''meetings'']'), ('meeting_actions', 'delete', 'meetings', 'ARRAY[''meetings'']'),$a$;
  new := $a$    ('assignment_readiness', 'delete', 'procurement', 'coalesce((SELECT x.parts FROM pg_temp.reset_ent x WHERE x.entity_id = t.procurement_entity_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''procurement''] ELSE ''{}''::text[] END)'),
    ('hlc_legacy_migrations', 'delete', 'hlc', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.hlc_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''hlc''] ELSE ''{}''::text[] END)'),
    ('hlc_pr_links', 'delete', '*', 'coalesce((SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.hlc_record_id), ARRAY[''hlc'']) || CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''procurement''] ELSE coalesce((SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.procurement_entity_id), ''{}''::text[]) END'),
    ('snags', 'delete', 'quality', 'ARRAY[''quality'']'),
    ('snag_photos', 'delete', 'quality', 'ARRAY[''quality'']'), ('snag_level_voters', 'delete', 'quality', 'ARRAY[''quality'']'),
    ('issues', 'delete', 'issues', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''issues''] ELSE ''{}''::text[] END)'), ('risks', 'delete', 'risks', 'coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id = t.register_record_id), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''risks''] ELSE ''{}''::text[] END)'),$a$;
  IF (length(def) - length(replace(def, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'data_reset_plan: the legacy register projection list was not found exactly once (3991)';
  END IF;
  new_def := replace(def, old, new);
  EXECUTE new_def;

  def := pg_get_functiondef('public.data_reset_core(boolean, text, jsonb, uuid, uuid, text[], uuid[])'::regprocedure);
  old := $a$    'rf_design_records', 'acquisition_candidates', 'procurement_records', 'gecol_records', 'hlc_records', 'permit_records', 'quality_inspections', 'issues',
    'risks', 'readiness_handover', 'as_built_records', 'meeting_actions', 'meetings', 'site_scope_exceptions', 'change_requests', 'site_gate_state',$a$;
  new := $a$    'issues',
    'risks', 'site_scope_exceptions', 'change_requests', 'site_gate_state',$a$;
  IF (length(def) - length(replace(def, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'data_reset_core: the legacy register projection list was not found exactly once (3991)';
  END IF;
  new_def := replace(def, old, new);
  EXECUTE new_def;
END $$;


-- ---------------------------------------------------------------------------------------------------------------------
-- 3f. F5 (relations map): the same-site snag rule at the register layer. 0882 guarded quality_inspections.snag_id with a
--     trigger; the table drops in section 5, so the rule becomes a catalog validation on the quality register: a record
--     whose data names a snag of another site is refused with the same code and message (snag_other_site). Like the old
--     trigger it only bites when the record is saved, so old rows are never touched. Patched in place (0169's technique)
--     so reg_validate_catalog_base keeps its owner and settings.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('public.reg_validate_catalog_base(uuid)'::regprocedure);
  patched := replace(def,
    $a$IF r.record_type IS NULL THEN errs := errs || public.reg_err_item('/record_type', 'required', 'The record type (qc, snag, itp, ncr) is required.'); END IF;$a$,
    $b$IF r.record_type IS NULL THEN errs := errs || public.reg_err_item('/record_type', 'required', 'The record type (qc, snag, itp, ncr) is required.'); END IF;
    IF d ? 'snag_id' AND EXISTS (SELECT 1 FROM public.snags s WHERE s.id::text = d ->> 'snag_id' AND s.site_id IS DISTINCT FROM r.site_id) THEN errs := errs || public.reg_err_item('/data/snag_id', 'snag_other_site', 'The snag belongs to another site than this inspection.'); END IF;$b$);
  IF patched = def THEN RAISE EXCEPTION '3991: the record-type rule was not found in reg_validate_catalog_base'; END IF;
  EXECUTE patched;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4c. The two calculation triggers that died with the typed tables: calc_permit_change (0017, a permit changed: the site's gates, milestones and SLA
--     are recalculated) and calc_procurement_hlc_change (0042, an HLC order changed). The approved permits_hse record and the approved HLC-scope
--     procurement record are the rows the calculation reads now, so the refresh moves to register_records: only a record that is approved (or was
--     approved before this change) can alter what the calculation sees, a draft step never refreshes. Same function owner and grants as
--     calc_after_register_change.
CREATE OR REPLACE FUNCTION public.calc_after_register_record_change(p_op text, p_old public.register_records, p_new public.register_records) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_old_counts boolean := false;
  v_new_counts boolean := false;
BEGIN
  IF p_op = 'UPDATE' AND p_old.state IS NOT DISTINCT FROM p_new.state AND p_old.data IS NOT DISTINCT FROM p_new.data
     AND p_old.site_id IS NOT DISTINCT FROM p_new.site_id THEN RETURN; END IF;
  IF p_op = 'UPDATE' THEN
    v_old_counts := p_old.register_key IN ('permits_hse', 'procurement') AND p_old.state = 'approved' AND (p_old.register_key = 'permits_hse' OR coalesce(p_old.data ->> 'scope', '') = 'HLC');
  END IF;
  v_new_counts := p_new.register_key IN ('permits_hse', 'procurement') AND p_new.state = 'approved' AND (p_new.register_key = 'permits_hse' OR coalesce(p_new.data ->> 'scope', '') = 'HLC');
  IF v_old_counts AND p_old.site_id IS NOT NULL THEN PERFORM public.calc_refresh_site(p_old.site_id); END IF;
  IF v_new_counts AND p_new.site_id IS NOT NULL AND (NOT v_old_counts OR p_new.site_id IS DISTINCT FROM p_old.site_id OR p_op = 'INSERT') THEN PERFORM public.calc_refresh_site(p_new.site_id); END IF;
END $$;
ALTER FUNCTION public.calc_after_register_record_change(text, public.register_records, public.register_records) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.calc_after_register_record_change(text, public.register_records, public.register_records) FROM PUBLIC;
-- Row-trigger budget (docs/ops/trigger-budget.json): this rule runs inside the existing register_records insert/update trigger (outbound_on_register_record, patched at the end of
-- section 4b) and, for a delete, in the one statement trigger z_reg_after_delete (a statement trigger is not a row trigger). No row trigger is added for it.

-- 3g. sla_resolve_start_pre_0076 (reached through sla_resolve_start and sla_resolve_start_pre_0145): the PR:<scope> start event read the
--     procurement projection; it reads the approved procurement register records now (earliest PR date of the scope on the site). Rest unchanged.
CREATE OR REPLACE FUNCTION public.sla_resolve_start_pre_0076(p_task uuid, p_ref text)
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $fn$
DECLARE t public.task_instances%ROWTYPE; d date; months integer; days integer; key text; today date := public.cal_today(); part text; st text;
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_ref IS NULL OR p_ref = 'PRED' THEN
    SELECT max(public.sla_task_date(t.site_id, pd.code)) INTO d
    FROM public.task_predecessors tp JOIN public.task_definitions pd ON pd.id = tp.predecessor_id WHERE tp.task_def_id = t.task_def_id;
    RETURN coalesce(d, today);
  ELSIF p_ref = 'OPEN' THEN
    RETURN today;
  ELSIF p_ref LIKE '%|%' THEN
    -- Q2: the first event that applies on this site (D-1: MS4, or MS1 when the Site RFI is N/A). Its date may still be missing: the clock waits.
    FOREACH part IN ARRAY string_to_array(p_ref, '|') LOOP
      SELECT ti.state::text INTO st FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id
      WHERE ti.site_id = t.site_id AND td.code = part;
      CONTINUE WHEN st IS NULL OR st IN ('na', 'skipped');
      RETURN public.sla_task_date(t.site_id, part);
    END LOOP;
    RETURN NULL;
  ELSIF p_ref ~ '^G[0-9]+$' THEN
    RETURN (SELECT g.gate_date FROM public.gate_eval(t.site_id, p_ref) g);
  ELSIF p_ref LIKE 'PR:%' THEN
    RETURN (SELECT min(NULLIF(pr.data ->> 'pr_date', '')::date) FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.site_id, rgr.data
      FROM public.register_records rgr WHERE rgr.register_key = 'procurement' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL ORDER BY rgr.entity_id, rgr.version_no DESC) pr
      WHERE pr.site_id = t.site_id AND pr.data ->> 'scope' = substr(p_ref, 4));
  ELSIF p_ref LIKE 'DLPD:%:%' THEN
    key := split_part(p_ref, ':', 3);
    days := coalesce((public.calc_setting(key, 'null'::jsonb) #>> '{}')::integer, 90);
    d := public.sla_task_date(t.site_id, split_part(p_ref, ':', 2));
    RETURN CASE WHEN d IS NULL THEN NULL ELSE d + days END;
  ELSIF p_ref LIKE 'DLP:%:%' THEN
    key := split_part(p_ref, ':', 3);
    months := coalesce((public.calc_setting(key, 'null'::jsonb) #>> '{}')::integer, CASE WHEN key = 'dlp.months.cw' THEN 3 ELSE 12 END);
    d := public.sla_task_date(t.site_id, split_part(p_ref, ':', 2));
    RETURN CASE WHEN d IS NULL THEN NULL ELSE (d + make_interval(months => months))::date END;
  END IF;
  RETURN public.sla_task_date(t.site_id, p_ref);
END $fn$;

-- 5. The retired projection tables themselves (children first: meeting_actions before meetings). Every reader was repointed
-- in sections 3-3e; the preflight in section 2 verified that every row of every table has its register_records projection,
-- so nothing is lost. quality_snag_site_guard's trigger went with quality_inspections; the function follows here.
-- ---------------------------------------------------------------------------------------------------------------------
-- 4b. Warehouse installed quantity (main's 3900, G-10) read as_built_records and triggered on it. The As-Built register is the source now:
--     the approved, current, not voided cw_part and te_part records of the site, their q_* keys upper-cased as As-Built item codes and read as numbers
--     (what p4a_feed_as_built wrote into as_built_records.quantities; te wins over cw on a shared key, as the feed's || did). The sync functions keep
--     their names, owner and grants; the trigger moves to register_records for the as_built key (insert/update and delete as two triggers, because a
--     WHEN clause cannot read NEW on delete or OLD on insert). The item-link trigger on as_built_items is untouched (that table stays).
CREATE OR REPLACE FUNCTION wh_sync_site_installed(p_site UUID) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_region INTEGER;
  v_q      JSONB;
BEGIN
  SELECT s.region_id INTO v_region FROM public.sites s WHERE s.id = p_site;
  IF v_region IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.register_records rr WHERE rr.register_key = 'as_built' AND rr.site_id = p_site AND rr.record_type IN ('cw_part', 'te_part')
               AND rr.is_current AND rr.state = 'approved' AND rr.voided_at IS NULL) THEN
    SELECT coalesce(jsonb_object_agg(upper(substr(e.key, 3)), e.value::numeric), '{}'::jsonb) INTO v_q
    FROM (
      SELECT DISTINCT ON (x.key) x.key, x.value
      FROM (
        SELECT 1 AS ord, k.key, k.value FROM public.register_records rr, jsonb_each_text(rr.data) k
          WHERE rr.register_key = 'as_built' AND rr.site_id = p_site AND rr.record_type = 'cw_part' AND rr.is_current AND rr.state = 'approved' AND rr.voided_at IS NULL
        UNION ALL
        SELECT 2, k.key, k.value FROM public.register_records rr, jsonb_each_text(rr.data) k
          WHERE rr.register_key = 'as_built' AND rr.site_id = p_site AND rr.record_type = 'te_part' AND rr.is_current AND rr.state = 'approved' AND rr.voided_at IS NULL
      ) x
      WHERE x.key LIKE 'q\_%' AND x.value ~ '^-?[0-9]+(\.[0-9]+)?$'
      ORDER BY x.key, x.ord DESC
    ) e;
  END IF;

  IF v_q IS NOT NULL THEN
    INSERT INTO public.warehouse_site_qty (site_id, region_id, item_id, installed)
    SELECT p_site, v_region, i.warehouse_item_id, sum((v_q ->> i.code)::numeric)
    FROM public.as_built_items i
    WHERE i.is_active AND i.warehouse_item_id IS NOT NULL AND coalesce(v_q ->> i.code, '') ~ '^[0-9]+(\.[0-9]+)?$'
    GROUP BY i.warehouse_item_id
    ON CONFLICT (site_id, item_id) DO UPDATE SET installed = EXCLUDED.installed;
  END IF;

  UPDATE public.warehouse_site_qty q SET installed = 0
  WHERE q.site_id = p_site AND q.installed <> 0
    AND (v_q IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.as_built_items i
      WHERE i.warehouse_item_id = q.item_id AND i.is_active AND coalesce(v_q ->> i.code, '') ~ '^[0-9]+(\.[0-9]+)?$'));
END $$;

CREATE OR REPLACE FUNCTION wh_sync_all_installed() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT DISTINCT site_id FROM (
      SELECT rr.site_id FROM public.register_records rr WHERE rr.register_key = 'as_built' AND rr.site_id IS NOT NULL
      UNION SELECT site_id FROM public.warehouse_site_qty WHERE installed <> 0) x LOOP
    PERFORM public.wh_sync_site_installed(r.site_id);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.wh_installed_on_as_built_record(p_op text, p_old public.register_records, p_new public.register_records) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_new.register_key IS DISTINCT FROM 'as_built' THEN RETURN; END IF;
  IF p_op = 'UPDATE' AND p_old.data IS NOT DISTINCT FROM p_new.data AND p_old.state IS NOT DISTINCT FROM p_new.state AND p_old.is_current IS NOT DISTINCT FROM p_new.is_current
     AND p_old.voided_at IS NOT DISTINCT FROM p_new.voided_at AND p_old.site_id IS NOT DISTINCT FROM p_new.site_id THEN RETURN; END IF;
  IF p_new.site_id IS NOT NULL THEN PERFORM public.wh_sync_site_installed(p_new.site_id); END IF;
  IF p_op = 'UPDATE' AND p_old.site_id IS NOT NULL AND p_old.site_id IS DISTINCT FROM p_new.site_id THEN PERFORM public.wh_sync_site_installed(p_old.site_id); END IF;
END $$;
ALTER FUNCTION public.wh_installed_on_as_built_record(text, public.register_records, public.register_records) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.wh_installed_on_as_built_record(text, public.register_records, public.register_records) FROM PUBLIC;

DROP TRIGGER wh_installed_on_as_built ON public.as_built_records;
DROP FUNCTION public.wh_installed_on_as_built();
-- A delete: one statement trigger (not a row trigger) refreshes the calculation and the installed quantity of every site the deleted rows touched, after the rows are gone.
CREATE OR REPLACE FUNCTION public.reg_after_delete_effects() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT o.site_id FROM old_rows o WHERE o.site_id IS NOT NULL AND o.register_key IN ('permits_hse', 'procurement') AND o.state = 'approved'
             AND (o.register_key = 'permits_hse' OR coalesce(o.data ->> 'scope', '') = 'HLC') LOOP
    PERFORM public.calc_refresh_site(r.site_id);
  END LOOP;
  FOR r IN SELECT DISTINCT o.site_id FROM old_rows o WHERE o.site_id IS NOT NULL AND o.register_key = 'as_built' LOOP
    PERFORM public.wh_sync_site_installed(r.site_id);
  END LOOP;
  RETURN NULL;
END $$;
ALTER FUNCTION public.reg_after_delete_effects() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.reg_after_delete_effects() FROM PUBLIC;
CREATE TRIGGER z_reg_after_delete AFTER DELETE ON public.register_records
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.reg_after_delete_effects();

-- Insert and update: both rules run inside the existing register_records AFTER INSERT OR UPDATE trigger function (z_outbound_record, 0860), patched in place from its live text,
-- anchored and idempotent, same owner and rights. They run first, before the outbound-event early returns.
DO $$
DECLARE def text; pos int;
BEGIN
  def := pg_get_functiondef('public.outbound_on_register_record()'::regprocedure);
  IF position('calc_after_register_record_change' IN def) = 0 THEN
    pos := position(E'\nBEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION '3991: outbound_on_register_record has no BEGIN to patch'; END IF;
    EXECUTE left(def, pos + 6)
      || E'  IF TG_OP = \'INSERT\' THEN\n'
      || E'    PERFORM public.calc_after_register_record_change(\'INSERT\', NULL, NEW);\n'
      || E'    PERFORM public.wh_installed_on_as_built_record(\'INSERT\', NULL, NEW);\n'
      || E'  ELSE\n'
      || E'    PERFORM public.calc_after_register_record_change(\'UPDATE\', OLD, NEW);\n'
      || E'    PERFORM public.wh_installed_on_as_built_record(\'UPDATE\', OLD, NEW);\n'
      || E'    IF NEW.state = \'approved\' AND OLD.state IS DISTINCT FROM \'approved\' THEN PERFORM public.p4a_feed_on_approved_record(NEW.id, NEW.register_key, NEW.site_id); END IF;\n'
      || E'  END IF;\n'
      || substr(def, pos + 7);
  END IF;
END $$;

-- the existing data is recomputed from the register once
SELECT public.wh_sync_all_installed();

-- ---------------------------------------------------------------------------------------------------------------------
-- The archive (CLAUDE-2689-NOTE, data retention): a retired table is MOVED to the closed schema legacy_archive, never dropped.
-- legacy_archive_move(table) moves public.<table> there with its rows, its indexes and owned sequences; drops the foreign keys of the table (an
-- archive row must not hold a live site, user or record in place), its triggers and its row-security policies; makes row security ENABLED and FORCED
-- (no policy: closed to every role without BYPASSRLS); sets the owner pmis_definer; and removes every other right (PUBLIC and each grantee), including
-- the schema. No application role can read or write the archive. The owner of the system reads it with a database account, and drops it by a reviewed
-- migration once the retention period he sets has passed. Nothing here ever deletes a row. Idempotent: a table already moved is left as it is.
-- Invoker rights (the migration owner runs it); execute is not granted to PUBLIC.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.legacy_archive_move(p_table text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; reg regclass;
BEGIN
  IF p_table !~ '^[a-z][a-z0-9_]{0,62}$' THEN RAISE EXCEPTION 'legacy_archive_move: bad table name'; END IF;
  CREATE SCHEMA IF NOT EXISTS legacy_archive;
  COMMENT ON SCHEMA legacy_archive IS 'U-18: the retired typed projection tables, moved here with their rows instead of dropped. Closed to every application role; read by a database account; dropped only by a reviewed migration after the retention period.';
  REVOKE ALL ON SCHEMA legacy_archive FROM PUBLIC;
  reg := to_regclass(format('public.%I', p_table));
  IF reg IS NULL THEN RETURN; END IF;     -- already moved (or never existed): nothing to do
  IF to_regclass(format('legacy_archive.%I', p_table)) IS NOT NULL THEN
    RAISE EXCEPTION 'legacy_archive_move: legacy_archive.% already exists next to public.%; resolve by hand, nothing is dropped', p_table, p_table;
  END IF;
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = reg AND contype = 'f' LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', p_table, r.conname);
  END LOOP;
  FOR r IN SELECT tgname FROM pg_trigger WHERE tgrelid = reg AND NOT tgisinternal LOOP
    EXECUTE format('DROP TRIGGER %I ON public.%I', r.tgname, p_table);
  END LOOP;
  FOR r IN SELECT polname FROM pg_policy WHERE polrelid = reg LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.polname, p_table);
  END LOOP;
  EXECUTE format('ALTER TABLE public.%I SET SCHEMA legacy_archive', p_table);
  EXECUTE format('ALTER TABLE legacy_archive.%I ENABLE ROW LEVEL SECURITY', p_table);
  EXECUTE format('ALTER TABLE legacy_archive.%I FORCE ROW LEVEL SECURITY', p_table);
  EXECUTE format('ALTER TABLE legacy_archive.%I OWNER TO pmis_definer', p_table);
  EXECUTE format('REVOKE ALL ON TABLE legacy_archive.%I FROM PUBLIC', p_table);
  FOR r IN SELECT DISTINCT a.grantee::regrole::text AS g FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
           WHERE c.oid = format('legacy_archive.%I', p_table)::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner LOOP
    EXECUTE format('REVOKE ALL ON TABLE legacy_archive.%I FROM %s', p_table, r.g);
  END LOOP;
  FOR r IN SELECT s.oid::regclass::text AS sq FROM pg_class s JOIN pg_depend d ON d.objid = s.oid AND d.deptype IN ('a', 'i') AND d.refobjid = format('legacy_archive.%I', p_table)::regclass
           WHERE s.relkind = 'S' LOOP
    EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', r.sq);
  END LOOP;
  EXECUTE format('COMMENT ON TABLE legacy_archive.%I IS %L', p_table, 'U-18 archive of the retired table public.' || p_table || ': rows kept, no application access; drop only by a reviewed migration after the retention period.');
END $$;
REVOKE ALL ON FUNCTION public.legacy_archive_move(text) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON FUNCTION public.legacy_archive_move(text) FROM pmis_app; END IF; END $$;

-- the eleven tables are archived, not dropped (rows stay in legacy_archive)
SELECT public.legacy_archive_move('meeting_actions');
SELECT public.legacy_archive_move('meetings');
SELECT public.legacy_archive_move('rf_design_records');
SELECT public.legacy_archive_move('acquisition_candidates');
SELECT public.legacy_archive_move('procurement_records');
SELECT public.legacy_archive_move('gecol_records');
SELECT public.legacy_archive_move('hlc_records');
SELECT public.legacy_archive_move('permit_records');
SELECT public.legacy_archive_move('quality_inspections');
DROP FUNCTION public.quality_snag_site_guard();
SELECT public.legacy_archive_move('readiness_handover');
SELECT public.legacy_archive_move('as_built_records');

-- PENDING (next commits on this branch, before the PR opens): [3b-5 DONE: all SQL repoints + patches + drops + prisma models]
--   4. site_merge_tables() loses the ten retired tables; data_reset_plan()/data_reset_core() lose the eleven (anchor-checked in-place patch).
--   5. ARCHIVE (move to legacy_archive, rows kept; CLAUDE-2689-NOTE) meeting_actions, meetings, rf_design_records, acquisition_candidates, procurement_records, gecol_records, hlc_records,
--      permit_records, quality_inspections, readiness_handover, as_built_records; prisma models removed; API readers repointed; tests re-seeded.
-- ---------------------------------------------------------------------------------------------------------------------
