-- 4681_dp_row_record_link: LNK-16 (links/relations), a typed link from a daily-plan row to a register record.
-- Mirror: db/sql/4681_dp_row_record_link.sql (kept byte-identical).
--
-- WHAT THIS ADDS. A row of the Daily Plan can name the register record it works on (the snag, the procurement record, the RN, ...). The link is typed:
-- it names the register (link_register_key) and holds the logical record id (link_record_id = register_records.entity_id, as the register link columns
-- store it). The record must belong to the site of the plan row (or be a global record) and be one the caller may read. Off by default: ui.features
-- section daily_plan_links {enabled}; while off the write door refuses and the Related records source stays out.
--   1. daily_plan_rows gains link_register_key (REFERENCES register_definitions, ON UPDATE CASCADE) and link_record_id (uuid); both or neither
--      (CHECK). No new table, no permission key, no RLS change: the row keeps the region row security of 0149 and the L1 edit right of the plan.
--   2. NEW DOOR dp_set_row_link(region, date, site, register, record, version): the same gates as dp_save_row (dp_for_change + dp_require_entry L1,
--      unlocked day, If-Match version, the site must be a visible row of the plan). record NULL clears the link. Every change audited with before and
--      after through the same daily_plan.row_changed action. pmis_app executes this door only.
--   3. Read: dp_row_json (patched in place by anchor) gains `link` = the label and page of the record through custom_link_json (4580, reused, not
--      duplicated); a record the caller may not read shows the bare id with no label; a frozen (locked) row keeps whatever the link was at lock time.
--   4. Related records panel: record_related (patched in place by anchor) gains the new source in the closed table-link list: the plan rows that link
--      to this record, through dp_record_links (definer; daily_plan_rows stays sealed from pmis_app; per-row region scope and the Daily Plan view
--      right are checked inside).
--   5. ui.features gains the section daily_plan_links {enabled} (seed and validate patched in place, the 1444/1531 pattern).
-- Nothing is blocked, no existing row, function, grant or panel group changes, and no plan row has a link until an L1 holder sets one.
--
-- SECURITY. Every new function is SECURITY DEFINER with search_path = pg_catalog, public, pg_temp, owned by pmis_definer, PUBLIC revoked, except
-- where noted. pmis_app executes dp_set_row_link, dp_record_links and dp_link_on only. The record check runs with the caller's own regions
-- (wf_actor_regions of the register), so a person cannot link what they cannot read.
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The two columns (both or neither)
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.daily_plan_rows
  ADD COLUMN link_register_key text REFERENCES public.register_definitions (register_key) ON UPDATE CASCADE,
  ADD COLUMN link_record_id uuid,
  ADD CONSTRAINT daily_plan_rows_link_pair CHECK ((link_register_key IS NULL) = (link_record_id IS NULL));
CREATE INDEX daily_plan_rows_link_idx ON public.daily_plan_rows (link_register_key, link_record_id) WHERE link_record_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The feature switch (ui.features, section daily_plan_links; absent means off)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION dp_link_on_unchecked() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'daily_plan_links', 'enabled'])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

-- The app door of dp_link_on_unchecked: a signed-in actor only. dp_set_row_link and the record_related patch call the
-- worker directly (record_related runs on the related panel; the row writer is already behind the daily-plan change door).
CREATE OR REPLACE FUNCTION dp_link_on() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN public.dp_link_on_unchecked();
END $$;

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"daily_plan_links": {"enabled": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''daily_plan_links'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'daily_plan_links';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/daily_plan_links', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/sections/daily_plan_links/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/daily_plan_links/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"daily_plan_links"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/daily_plan_links' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The write door
-- ---------------------------------------------------------------------------------------------------------------------
-- PUT /daily-plans/{date}/regions/{region_id}/sites/{site_id}/link. p_record NULL clears the link. The record must be a current, not voided record of
-- the named register, of the same site as the plan row (or a global record), and readable by the caller (their own regions on that register).
CREATE OR REPLACE FUNCTION dp_set_row_link(p_region integer, p_date date, p_site uuid, p_register text, p_record uuid, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p public.daily_plans%ROWTYPE; existed boolean; old public.daily_plan_rows%ROWTYPE; nr public.daily_plan_rows%ROWTYPE;
  regs integer[]; visible boolean; s public.sites%ROWTYPE;
BEGIN
  IF NOT public.dp_link_on_unchecked() THEN
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'Links from a plan row to a register record are off (Settings > Screens > Interface).'));
  END IF;
  existed := EXISTS (SELECT 1 FROM public.daily_plans WHERE region_id = p_region AND plan_date = p_date);
  p := public.dp_for_change(p_region, p_date, p_version);
  PERFORM public.dp_require_entry(p_region);
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  old := public.dp_stored(p.id, p_site);
  visible := s.id IS NOT NULL AND s.region_id = p_region
             AND ((old.id IS NOT NULL AND NOT old.removed AND (old.origin = 'added' OR EXISTS (SELECT 1 FROM public.dp_auto_sites(p_region, p_date) a WHERE a.site_id = p_site)))
                  OR (old.id IS NULL AND EXISTS (SELECT 1 FROM public.dp_auto_sites(p_region, p_date) a WHERE a.site_id = p_site)));
  IF NOT visible THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site is not in this plan.')); END IF;

  IF p_record IS NOT NULL THEN
    IF p_register IS NULL OR NOT EXISTS (SELECT 1 FROM public.register_definitions rd WHERE rd.register_key = p_register AND rd.is_active AND rd.enabled) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/register_key', 'invalid', 'An existing register.')));
    END IF;
    regs := public.wf_actor_regions(p_register, 'view');
    IF NOT EXISTS (SELECT 1 FROM public.register_records rr
                   WHERE rr.entity_id = p_record AND rr.register_key = p_register AND rr.is_current AND rr.state <> 'voided'
                     AND (rr.site_id = p_site OR rr.is_global)
                     AND (regs IS NULL OR rr.is_global OR rr.region_id = ANY (regs))) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/record_id', 'not_found', 'The record does not exist, is not of this site, or is not visible to you.')));
    END IF;
  END IF;

  INSERT INTO public.daily_plan_rows (plan_id, region_id, site_id, origin, link_register_key, link_record_id, updated_by, updated_at)
  VALUES (p.id, p_region, p_site, coalesce(old.origin, 'auto'),
          CASE WHEN p_record IS NULL THEN NULL ELSE p_register END, p_record, public.app_actor(), clock_timestamp())
  ON CONFLICT (plan_id, site_id) DO UPDATE SET link_register_key = EXCLUDED.link_register_key, link_record_id = EXCLUDED.link_record_id,
    updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
  RETURNING * INTO nr;
  PERFORM public.dp_touch(p.id, existed);
  PERFORM public.log_audit_write('daily_plan.row_changed', 'daily_plan', p.id::text,
    coalesce(public.dp_audit_row(old), '{}'::jsonb) || jsonb_build_object('link_register_key', old.link_register_key, 'link_record_id', old.link_record_id),
    coalesce(public.dp_audit_row(nr), '{}'::jsonb) || jsonb_build_object('link_register_key', nr.link_register_key, 'link_record_id', nr.link_record_id, 'plan_date', p_date),
    NULL, p_site, p_region);
  RETURN public.daily_plan_json(p_date, ARRAY[p_region]);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Read: the link in the row json, and the new source of the Related records panel
-- ---------------------------------------------------------------------------------------------------------------------
-- the link of one row for display: register, id, label and page; no label when the caller may not read the record (the bare id shows, the rule of 4580)
CREATE OR REPLACE FUNCTION dp_row_link_json(p_row public.daily_plan_rows) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF p_row.id IS NULL OR p_row.link_record_id IS NULL THEN RETURN NULL; END IF;
  regs := public.wf_actor_regions(p_row.link_register_key, 'view');
  IF regs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_records rr
                                      WHERE rr.entity_id = p_row.link_record_id AND rr.register_key = p_row.link_register_key AND rr.is_current
                                        AND (rr.is_global OR rr.region_id = ANY (regs))) THEN
    RETURN jsonb_build_object('register_key', p_row.link_register_key, 'id', p_row.link_record_id, 'label', NULL, 'href', NULL);
  END IF;
  RETURN coalesce(public.custom_link_json('record', p_row.link_register_key, p_row.link_record_id), jsonb_build_object('label', NULL, 'href', NULL))
         || jsonb_build_object('register_key', p_row.link_register_key, 'id', p_row.link_record_id);
END $$;

-- dp_row_json gains the link (patched in place, idempotent)
DO $$
DECLARE def text; anchor text := E'\'reason\', p_row.reason, \'remark\', p_row.remark,';
BEGIN
  def := pg_get_functiondef('public.dp_row_json(integer, date, uuid, public.daily_plan_rows)'::regprocedure);
  IF position('dp_row_link_json' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'dp_row_json: the reason/remark anchor was not found'; END IF;
    EXECUTE replace(def, anchor, E'\'reason\', p_row.reason, \'remark\', p_row.remark, \'link\', public.dp_row_link_json(p_row),');
  END IF;
END $$;

-- the plan rows that link to one record (for record_related): definer, because daily_plan_rows is sealed from pmis_app; the region scope and the
-- Daily Plan view right of the caller are checked row by row
CREATE OR REPLACE FUNCTION dp_record_links(p_register text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN coalesce(jsonb_agg(j ORDER BY j ->> 'plan_date' DESC, j ->> 'title'), '[]'::jsonb) FROM (
    SELECT jsonb_strip_nulls(jsonb_build_object(
             'entity_id', r.id, 'record_id', r.id, 'site_id', r.site_id,
             'title', s.site_code || ' · ' || to_char(d.plan_date, 'YYYY-MM-DD'),
             'plan_date', d.plan_date, 'region_id', r.region_id)) AS j
    FROM public.daily_plan_rows r
    JOIN public.daily_plans d ON d.id = r.plan_id
    JOIN public.sites s ON s.id = r.site_id
    WHERE r.link_register_key = p_register AND r.link_record_id = p_entity AND NOT r.removed
      AND public.app_region_check(r.region_id)
      AND public.dp_right(public.app_actor(), r.region_id, 'view')
    ORDER BY d.plan_date DESC, s.site_code LIMIT 200) z);
END $$;

-- record_related gains the new source in the closed table-link list (patched in place, idempotent)
DO $$
DECLARE def text; anchor text := E'  END LOOP;\n  RETURN out;';
BEGIN
  def := pg_get_functiondef('public.record_related(text, uuid)'::regprocedure);
  IF position('dp_record_links' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'record_related: the end of the link loop was not found'; END IF;
    EXECUTE replace(def, anchor,
E'  END LOOP;
  -- LNK-16 (4681): the daily-plan rows that link to this record, while the feature is on
  IF public.dp_link_on_unchecked() THEN
    items := public.dp_record_links(p_register, p_entity);
    IF jsonb_array_length(items) > 0 THEN
      out := out || jsonb_build_array(jsonb_build_object(''direction'', ''from'', ''register_key'', ''daily_plan'', ''field'', ''record_link'', ''items'', items));
    END IF;
  END IF;
  RETURN out;');
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Owners and grants
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dp_link_on()', 'dp_link_on_unchecked()', 'dp_set_row_link(integer, date, uuid, text, uuid, integer)', 'dp_row_link_json(public.daily_plan_rows)', 'dp_record_links(text, uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dp_link_on() TO pmis_app;
    GRANT EXECUTE ON FUNCTION dp_set_row_link(integer, date, uuid, text, uuid, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION dp_record_links(text, uuid) TO pmis_app;
  END IF;
END $$;
