-- 202701021606_gantt_stage_links (contract 0.15.2740): draw a dependency between two stages of ONE site on the Gantt, through Change Control (N-057, third part).
-- Mirror: apps/api/prisma/migrations/202701021606_gantt_stage_links/migration.sql (byte-identical). Depends on 0839 (p4a_feed_change patch point, gd_apply_date),
-- 1740, 0062 (reg_save_record) and 0146 (data_reset_plan).
--
-- Why a table: task_predecessors belongs to the workflow DEFINITION and is shared by every site; a link drawn for one site needs its own store.
--   1. NEW TABLE site_stage_links (site_id, from_code, to_code, created_at, created_by, source_record). RLS forced, a policy for sham_definer only, nothing
--      granted to sham_app (app_grants.sql revokes it). Read through site_stage_links_list(); written only by gd_apply_link() at a final approval.
--      Kept by the data reset (data_reset_plan() patched in place); its rows still go with their site (ON DELETE CASCADE).
--   2. site_propose_stage_link(site, from, to, action, reason): one Change Control draft ('Baseline Re-plan', field_item site.stage_link.<from>.<to>,
--      old and new value 'none' or 'linked'), entered as L1 through reg_save_record like site_propose_date. The same rights and approval levels apply.
--   3. gd_apply_link(record) and the p4a_feed_change patch (in place, anchor checked): on the final approval the link is inserted or deleted and audited.
--      A withdrawal changes nothing.
-- A link goes from a stage to a LATER stage (higher seq) of the same site workflow, so a cycle cannot be drawn. The workflow engine does not read these links
-- (it locks successors by pipeline order); they are drawn and reported only.
-- No new permission key. Every function is SECURITY DEFINER with search_path = pg_catalog, public, pg_temp, owned by sham_definer, PUBLIC revoked.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS site_stage_links (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id       uuid NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  from_code     text NOT NULL CHECK (from_code ~ '^[A-Za-z0-9_-]{1,40}$'),
  to_code       text NOT NULL CHECK (to_code ~ '^[A-Za-z0-9_-]{1,40}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES users (id),
  source_record uuid,
  CONSTRAINT site_stage_links_distinct CHECK (from_code <> to_code),
  CONSTRAINT site_stage_links_unique UNIQUE (site_id, from_code, to_code)
);
ALTER TABLE site_stage_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_stage_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_stage_links_definer ON site_stage_links;
CREATE POLICY site_stage_links_definer ON site_stage_links FOR ALL TO sham_definer USING (true) WITH CHECK (true);
ALTER TABLE site_stage_links OWNER TO sham_definer;
REVOKE ALL ON site_stage_links FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON site_stage_links TO sham_definer;
COMMENT ON TABLE site_stage_links IS '2740 (N-057): a dependency between two stages of one site, drawn on the Gantt and approved through Change Control. Written only by gd_apply_link at a final approval. Read with site_stage_links_list. The workflow engine does not read it.';

-- The stage codes of a site (internal): the active stages of its workflow version, with their order.
CREATE OR REPLACE FUNCTION gd_site_stage_seq(p_site uuid, p_code text) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT st.seq FROM public.sites s JOIN public.stage_definitions st ON st.workflow_id = s.workflow_version_id AND st.is_active AND st.code = p_code WHERE s.id = p_site
$$;

-- The links of a site the caller may see (the sites view right and region of the site): [{from_code, to_code, created_at}].
CREATE OR REPLACE FUNCTION site_stage_links_list(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  regs := public.wf_actor_regions('sites', 'view');
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('from_code', l.from_code, 'to_code', l.to_code, 'created_at', l.created_at)
                                    ORDER BY public.gd_site_stage_seq(l.site_id, l.from_code), public.gd_site_stage_seq(l.site_id, l.to_code), l.id)
                   FROM public.site_stage_links l WHERE l.site_id = p_site), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION site_propose_stage_link(p_site uuid, p_from text, p_to text, p_action text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); s public.sites%ROWTYPE; regs int[]; fs int; ts_ int; cid text; rid uuid; errs jsonb := '[]'::jsonb; have boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  regs := public.wf_actor_regions('sites', 'view');
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN errs := errs || public.reg_err_item('/reason', 'required', 'A proposal needs a reason.'); END IF;
  IF p_action IS NULL OR p_action NOT IN ('add', 'remove') THEN errs := errs || public.reg_err_item('/action', 'invalid', 'The action is add or remove.'); END IF;
  fs := public.gd_site_stage_seq(p_site, coalesce(p_from, ''));
  ts_ := public.gd_site_stage_seq(p_site, coalesce(p_to, ''));
  IF fs IS NULL THEN errs := errs || public.reg_err_item('/from_code', 'unknown_stage', 'The site has no stage with this code.'); END IF;
  IF ts_ IS NULL THEN errs := errs || public.reg_err_item('/to_code', 'unknown_stage', 'The site has no stage with this code.'); END IF;
  IF fs IS NOT NULL AND ts_ IS NOT NULL AND fs >= ts_ THEN errs := errs || public.reg_err_item('/to_code', 'not_later_stage', 'A link goes from a stage to a later stage.'); END IF;
  IF jsonb_array_length(errs) = 0 THEN
    have := EXISTS (SELECT 1 FROM public.site_stage_links l WHERE l.site_id = p_site AND l.from_code = p_from AND l.to_code = p_to);
    IF p_action = 'add' AND have THEN errs := errs || public.reg_err_item('/to_code', 'link_exists', 'The two stages are linked already.'); END IF;
    IF p_action = 'remove' AND NOT have THEN errs := errs || public.reg_err_item('/to_code', 'link_missing', 'There is no link between these stages to remove.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  cid := 'GLC-' || s.site_code || '-' || upper(left(p_from, 8)) || '-' || upper(left(p_to, 8)) || '-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || substr(md5(random()::text), 1, 4);
  rid := public.reg_save_record('change_control', NULL, NULL, p_site, NULL,
    jsonb_build_object('change_id', cid, 'change_type', 'Baseline Re-plan', 'change_scope', 'Field', 'field_item', 'site.stage_link.' || p_from || '.' || p_to,
                       'old_value', CASE WHEN p_action = 'add' THEN 'none' ELSE 'linked' END, 'new_value', CASE WHEN p_action = 'add' THEN 'linked' ELSE 'none' END,
                       'reason', btrim(p_reason), 'request_date', current_date::text), NULL, NULL, false);
  PERFORM public.log_audit_write('stage_link_proposed', 'site', p_site::text, NULL,
    jsonb_build_object('from_code', p_from, 'to_code', p_to, 'action', p_action, 'record_id', rid), btrim(p_reason), p_site, s.region_id);
  RETURN jsonb_build_object('record_id', rid, 'change_id', cid, 'from_code', p_from, 'to_code', p_to, 'action', p_action);
END $$;

-- The approved feed applies the link (patched in place below).
CREATE OR REPLACE FUNCTION gd_apply_link(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.register_records%ROWTYPE; item text; parts text[]; f text; t text; nv text; fs int; ts_ int;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  item := coalesce(r.data ->> 'field_item', '');
  parts := string_to_array(substr(item, length('site.stage_link.') + 1), '.');
  nv := coalesce(r.data ->> 'new_value', '');
  IF array_length(parts, 1) IS DISTINCT FROM 2 OR nv NOT IN ('linked', 'none') OR r.site_id IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'detail', 'the link request is not valid');
  END IF;
  f := parts[1]; t := parts[2];
  fs := public.gd_site_stage_seq(r.site_id, f); ts_ := public.gd_site_stage_seq(r.site_id, t);
  IF fs IS NULL OR ts_ IS NULL OR fs >= ts_ THEN RETURN jsonb_build_object('applied', false, 'detail', 'a stage of the link no longer exists or is not in order'); END IF;
  IF nv = 'linked' THEN
    INSERT INTO public.site_stage_links (site_id, from_code, to_code, created_by, source_record) VALUES (r.site_id, f, t, r.approved_by, r.id) ON CONFLICT (site_id, from_code, to_code) DO NOTHING;
  ELSE
    DELETE FROM public.site_stage_links WHERE site_id = r.site_id AND from_code = f AND to_code = t;
  END IF;
  RETURN jsonb_build_object('applied', true, 'from_code', f, 'to_code', t, 'linked', nv = 'linked');
END $$;

DO $$
DECLARE def text; anchor text := E'  -- Cancellation (rules.md 2.4)'; patch text;
BEGIN
  def := pg_get_functiondef(to_regprocedure('public.p4a_feed_change(uuid)'));
  IF position('gd_apply_link' IN def) > 0 THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'p4a_feed_change: the anchor (Cancellation block) is missing, patch not applied'; END IF;
  patch := E'  -- a stage link drawn on the Gantt applies to the site on the final approval (N-057)\n'
        || E'  IF NOT wd AND ct = ''Baseline Re-plan'' AND coalesce(d ->> ''field_item'', '''') LIKE ''site.stage_link.%'' AND r.site_id IS NOT NULL THEN\n'
        || E'    applied_ := public.gd_apply_link(r.id);\n'
        || E'    IF coalesce((applied_ ->> ''applied'')::boolean, false) THEN\n'
        || E'      UPDATE public.change_requests SET status = ''applied'', applied = applied_ WHERE id = r.entity_id;\n'
        || E'      PERFORM public.p4a_audit(''stage_link_applied'', ''site'', r.site_id::text, NULL, applied_, ''approved Change Control '' || code, r.site_id, r.region_id);\n'
        || E'    END IF;\n'
        || E'  END IF;\n';
  EXECUTE replace(def, anchor, patch || anchor);
END $$;

-- Data reset coverage: KEEP (the 2730 pattern: patched in place, anchor checked).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''site_stage_links''' IN def) = 0 THEN
    IF position('''library_form_templates'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor library_form_templates was not found'; END IF;
    EXECUTE replace(def, '''library_form_templates'',', '''library_form_templates'', ''site_stage_links'',');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.site_stage_links TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['gd_site_stage_seq(uuid,text)', 'site_stage_links_list(uuid)', 'site_propose_stage_link(uuid,text,text,text,text)', 'gd_apply_link(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION site_stage_links_list(uuid) TO sham_app;
    GRANT EXECUTE ON FUNCTION site_propose_stage_link(uuid,text,text,text,text) TO sham_app;
  END IF;
END $$;
