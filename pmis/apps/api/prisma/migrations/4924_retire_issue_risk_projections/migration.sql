-- 4924_retire_issue_risk_projections: U-18 part 2 - the Issues and Risks registers lose their typed projection tables.
-- Mirror: db/sql/4924_retire_issue_risk_projections.sql (kept identical to prisma/migrations/4924_retire_issue_risk_projections/migration.sql).
--
--   Part 1 (3991) retired the eleven other projections and built the no-loss guard. This migration retires the last two:
--   every reader of issues/risks reads the approved register_records rows directly (the typed id was the register entity_id,
--   as the retired feed wrote it). The preflight aborts the migration before any DROP when a typed row has no register
--   projection.
--
--   1. Preflight: reg_projection_guard (3991) over issues and risks, entity mode.
--   2. Writer removals: p4a_feed_issue_risk drops and p4a_feed_on_approved_record (3991) loses the issues/risks arm;
--      the dispatch stays inside outbound_on_register_record() (9880), no trigger is added.
--   3. Reader repoint inside SQL: the issue branch of view site_master_values reads register_records (the view is
--      re-stated in full from the 3991 text with only this branch changed).
--   4. reg_clean_cell (0883): the issue/risk action-link arms check the register.
--   5. meeting_action_followup (0883) re-stated on the register; the risk arm keeps the retired feed's assessed-only
--      membership (an unassessed risk was never projected, so it never flagged - never a 0 score).
--   6. Lists in step: field_table maps the issue/risk entity types to register_records; site_merge_tables loses issues;
--      data_reset_plan and data_reset_core lose the two names (in place, anchor hit-count checked).
--   7. Drops: issues, risks. The prisma models go with them.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Preflight: every typed row must have its register_records projection, or the migration stops before any DROP.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  PERFORM public.reg_projection_guard('issues', 'issues', 'entity');
  PERFORM public.reg_projection_guard('risks', 'risks', 'entity');
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The feed and its dispatch arm.
-- ---------------------------------------------------------------------------------------------------------------------
-- The dispatch itself is not a trigger of its own: 3991 dropped zz_p4a_feed and p4a_feed_on_approved()
-- and folded the feed into outbound_on_register_record() through p4a_feed_on_approved_record()
-- (patched in by 9880, after 8110/8111 replace that function). So the issues/risks arm goes from
-- p4a_feed_on_approved_record() here, in the 3991 shape, and no row trigger is added back.
CREATE OR REPLACE FUNCTION public.p4a_feed_on_approved_record(p_id uuid, p_key text, p_site uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  CASE p_key
    WHEN 'change_control' THEN PERFORM public.p4a_feed_change(p_id);
    WHEN 'rf_design' THEN IF p_site IS NOT NULL THEN PERFORM public.p4a_feed_rf(p_id); END IF;
    WHEN 'acquisition' THEN IF p_site IS NOT NULL THEN PERFORM public.p4a_feed_acquisition(p_id); END IF;
    ELSE NULL;
  END CASE;
END $$;
ALTER FUNCTION public.p4a_feed_on_approved_record(uuid, text, uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.p4a_feed_on_approved_record(uuid, text, uuid) FROM PUBLIC;

DROP FUNCTION public.p4a_feed_issue_risk(uuid);

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The issue branch of site_master_values (main's 0158 name; the view is re-stated from the final 3991 text, only this branch changed).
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
  FROM (
    SELECT DISTINCT ON (r.entity_id) r.entity_id, r.site_id, r.id AS register_record_id,
      coalesce(r.data ->> 'pending_issue', '?') AS title,
      concat_ws(E'\n', r.data ->> 'root_cause', r.data ->> 'corrective_action', r.data ->> 'remark') AS detail,
      r.data ->> 'owner_text' AS owner_text,
      CASE WHEN r.data ->> 'owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'owner_user')::uuid END AS owner_id,
      CASE WHEN r.data ->> 'raised_date' ~ '^\d{4}-\d{2}-\d{2}$' THEN (r.data ->> 'raised_date')::date END AS raised_date,
      CASE WHEN lower(coalesce(r.data ->> 'issue_status', '')) ~ '^(closed|resolved|done|cancel)' THEN 'closed' ELSE 'open' END AS status
    FROM public.register_records r
    WHERE r.register_key = 'issues' AND r.state = 'approved' AND r.is_current AND r.voided_at IS NULL AND r.site_id IS NOT NULL AND r.data ->> 'raised_date' ~ '^\d{4}-\d{2}-\d{2}$'
    ORDER BY r.entity_id, r.version_no DESC
  ) iss
  ORDER BY iss.site_id, (iss.status = 'closed'), iss.raised_date DESC, iss.entity_id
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
-- 4. reg_clean_cell (0883): an action item's issue/risk link must name a record of the register, inside the caller's
--    regions (a risk can also be global). Patched in place, anchor hit-count checked.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; patched text; old text; new text;
BEGIN
  def := pg_get_functiondef('public.reg_clean_cell(jsonb,jsonb)'::regprocedure);
  old := $a$OR NOT EXISTS (SELECT 1 FROM public.issues i WHERE i.id = t::uuid AND public.app_region_check(i.region_id)) THEN$a$;
  new := $b$OR NOT EXISTS (SELECT 1 FROM public.register_records i WHERE i.register_key = 'issues' AND i.entity_id = t::uuid AND i.state <> 'voided' AND public.app_region_check(i.region_id)) THEN$b$;
  IF (length(def) - length(replace(def, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'reg_clean_cell: the issue arm anchor was not found exactly once (4924)';
  END IF;
  patched := replace(def, old, new);
  def := patched;
  old := $a$OR NOT EXISTS (SELECT 1 FROM public.risks r WHERE r.id = t::uuid AND (r.is_global OR public.app_region_check(r.region_id))) THEN$a$;
  new := $b$OR NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key = 'risks' AND r.entity_id = t::uuid AND r.state <> 'voided' AND (r.is_global OR public.app_region_check(r.region_id))) THEN$b$;
  IF (length(def) - length(replace(def, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'reg_clean_cell: the risk arm anchor was not found exactly once (4924)';
  END IF;
  patched := replace(def, old, new);
  EXECUTE patched;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. meeting_action_followup (0883), re-stated in full: open actions whose linked issue, risk or task is already closed.
--    The issue arm keeps the retired feed's guards (a site row whose raised date parses); the risk arm keeps its
--    assessed-only membership (probability and impact present - an unassessed risk was never projected).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION meeting_action_followup()
RETURNS TABLE (entity_id uuid, description text, link_kind text, link_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH cur AS (
    SELECT DISTINCT ON (r.entity_id) r.entity_id, r.data FROM public.register_records r
    WHERE r.register_key = 'meetings' AND r.state = 'approved' AND r.is_current AND r.voided_at IS NULL ORDER BY r.entity_id, r.version_no DESC
  ), a AS (
    SELECT c.entity_id, x ->> 'description' AS description, x FROM cur c, jsonb_array_elements(coalesce(c.data -> 'action_items_list', '[]'::jsonb)) x
    WHERE x ->> 'closed_date' IS NULL
  )
  SELECT a.entity_id, a.description, 'issue', (a.x ->> 'issue_id')::uuid FROM a JOIN (
    SELECT DISTINCT ON (r.entity_id) r.entity_id, public.p4a_status(r.data ->> 'issue_status') AS status
    FROM public.register_records r
    WHERE r.register_key = 'issues' AND r.state = 'approved' AND r.is_current AND r.voided_at IS NULL AND r.site_id IS NOT NULL AND public.p4a_date(r.data ->> 'raised_date') IS NOT NULL
    ORDER BY r.entity_id, r.version_no DESC
  ) i ON i.entity_id::text = a.x ->> 'issue_id' WHERE i.status::text = 'closed'
  UNION ALL
  SELECT a.entity_id, a.description, 'risk', (a.x ->> 'risk_id')::uuid FROM a JOIN (
    SELECT DISTINCT ON (r.entity_id) r.entity_id, public.p4a_status(r.data ->> 'status') AS status
    FROM public.register_records r
    WHERE r.register_key = 'risks' AND r.state = 'approved' AND r.is_current AND r.voided_at IS NULL
      AND public.p4a_num(r.data -> 'probability') IS NOT NULL AND public.p4a_num(r.data -> 'impact') IS NOT NULL
    ORDER BY r.entity_id, r.version_no DESC
  ) rk ON rk.entity_id::text = a.x ->> 'risk_id' WHERE rk.status::text = 'closed'
  UNION ALL
  SELECT a.entity_id, a.description, 'task', (a.x ->> 'task_id')::uuid FROM a JOIN public.task_instances t ON t.id::text = a.x ->> 'task_id' WHERE t.state::text = 'approved'
$$;
ALTER FUNCTION meeting_action_followup() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION meeting_action_followup() FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Lists in step.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION field_table(e "FieldEntityType") RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE e::text
    WHEN 'site' THEN 'sites' WHEN 'milestone' THEN 'stage_definitions' WHEN 'gate' THEN 'phase_gate_rules' WHEN 'task_instance' THEN 'task_instances' WHEN 'rf_design' THEN 'register_records'
    WHEN 'acquisition' THEN 'register_records' WHEN 'procurement' THEN 'register_records'
    WHEN 'gecol' THEN 'register_records' WHEN 'hlc' THEN 'register_records' WHEN 'permit' THEN 'register_records'
    WHEN 'warehouse_item' THEN 'warehouse_items' WHEN 'warehouse_serial' THEN 'warehouse_serials'
    WHEN 'quality' THEN 'register_records' WHEN 'issue' THEN 'register_records' WHEN 'risk' THEN 'register_records'
    WHEN 'change_request' THEN 'change_requests' WHEN 'readiness' THEN 'register_records'
    WHEN 'as_built' THEN 'register_records' WHEN 'meeting' THEN 'register_records' WHEN 'external_party' THEN 'external_parties'
  END
$$;

CREATE OR REPLACE FUNCTION site_merge_tables() RETURNS TABLE (tbl text, one_per_site boolean)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES ('register_records', false),
    ('snags', false), ('change_requests', false), ('warehouse_serials', false), ('document_slots', false)) v(tbl, one_per_site)
$$;

DO $$
DECLARE def text; new_def text; old text; new text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  new_def := regexp_replace(def, E'    \\(''issues'', ''delete'', ''issues'', [^\\n]*\\(''risks'', ''delete'', ''risks'', [^\\n]*\\),\\n', '');
  IF new_def = def OR new_def LIKE '%(''issues'', ''delete''%' OR new_def LIKE '%(''risks'', ''delete''%'
     OR (length(def) - length(new_def)) < 100 THEN
    RAISE EXCEPTION 'data_reset_plan: the issues/risks names were not found exactly once (4924)';
  END IF;
  EXECUTE new_def;

  def := pg_get_functiondef('public.data_reset_core(boolean, text, jsonb, uuid, uuid, text[], uuid[])'::regprocedure);
  old := $a$    'issues',
    'risks', 'site_scope_exceptions', 'change_requests', 'site_gate_state',$a$;
  new := $a$    'site_scope_exceptions', 'change_requests', 'site_gate_state',$a$;
  IF (length(def) - length(replace(def, old, ''))) / length(old) <> 1 THEN
    RAISE EXCEPTION 'data_reset_core: the issues/risks names were not found exactly once (4924)';
  END IF;
  new_def := replace(def, old, new);
  EXECUTE new_def;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The last two retired projection tables. Every reader was repointed in sections 3-6 and in the API; the preflight in
--    section 1 verified that every row of each table has its register_records projection. Irreversible: rollback is a
--    database restore from a pre-migration backup (see HANDOVER).
-- ---------------------------------------------------------------------------------------------------------------------
DROP TABLE public.issues;
DROP TABLE public.risks;
