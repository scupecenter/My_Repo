-- 4224_gecol_pr_parity: grid power (GECOL) gets the purchase-request machinery optical fiber (HLC) has: G-B11 (auto-derived link), G-B12 (derive rules follow the link),
-- G-B13 (several requests per record, approval guard). Mirror: apps/api/prisma/migrations/4224_gecol_pr_parity/migration.sql (byte-identical). SAFE TO REPEAT. Additive.
--
-- SWITCH. registers.gecol_parity {enabled, guard_approval, version}, seeded OFF (owner decision pending: parity or a deliberate difference). Changed only through
-- admin_save_gecol_parity (reason, If-Match, audit); the generic settings door refuses the key (guarded key).
--   enabled        : Procurement accepts scope GECOL in MANUAL entry (rules.manual_scopes; refused_scopes and so the master import routing stay unchanged), and a GECOL record in entry gets procurement_record_id and pr_no from the site's scope-GECOL requests, as the HLC record does (reg_hlc_link_pr).
--   guard_approval : a GECOL record is approved only when every required request is approved (the HLC rule, without the HLC exception path).
-- G-B12 (derive.rules): the two gecol_* rules follow the declared link and fall back to the site (as hlc_*), only while they still hold the untouched 0363 values.
-- Ready-notify of the GECOL flow is a rule row of registers.ready_notify (migration 4216), not built again here.
-- No new row trigger on register_records: b_reg_hlc_link_pr is recreated with a wider WHEN and the function branches.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('registers.gecol_parity', '{"enabled": false, "guard_approval": false, "version": 0}'::jsonb,
        'Grid power purchase requests like optical fiber: derive the link from the site requests, and hold approval until they are approved (see migration 4224).', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_gecol_parity ON settings;
DROP TRIGGER IF EXISTS b_settings_gecol_parity_update ON settings;
DROP TRIGGER IF EXISTS b_settings_gecol_parity_delete ON settings;
CREATE TRIGGER b_settings_gecol_parity BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'registers.gecol_parity') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gecol_parity_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.gecol_parity' OR NEW.key = 'registers.gecol_parity') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gecol_parity_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.gecol_parity') EXECUTE FUNCTION settings_guarded_keys();

CREATE TABLE IF NOT EXISTS gecol_pr_links (
  gecol_record_id       UUID        NOT NULL REFERENCES register_records (id) ON DELETE CASCADE,
  procurement_entity_id UUID        NOT NULL,
  site_id               UUID        NOT NULL,
  region_id             INTEGER     NOT NULL,
  created_by            UUID,
  created_at            TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (gecol_record_id, procurement_entity_id)
);
CREATE INDEX IF NOT EXISTS gecol_pr_links_entity_idx ON gecol_pr_links (procurement_entity_id);
COMMENT ON TABLE gecol_pr_links IS '4224 (G-B13): the GECOL purchase requests a grid power record version covers. Written only by gecol_set_pr_links and the new-version copy.';
DROP TRIGGER IF EXISTS a_reg_backstop ON gecol_pr_links;
CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON gecol_pr_links FOR EACH ROW EXECUTE FUNCTION reg_backstop();
ALTER TABLE gecol_pr_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE gecol_pr_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON gecol_pr_links;
DROP POLICY IF EXISTS rls_seed_write ON gecol_pr_links;
CREATE POLICY rls_select ON gecol_pr_links FOR SELECT USING (app_region_read(false, region_id));
CREATE POLICY rls_seed_write ON gecol_pr_links FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON gecol_pr_links TO pmis_definer;
ALTER TABLE gecol_pr_links OWNER TO pmis_definer;
REVOKE ALL ON gecol_pr_links FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON gecol_pr_links FROM pmis_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON gecol_pr_links TO pmis_reset_owner; END IF;
END $$;

-- data reset: KEEP table (the reset role gets SELECT and UPDATE only, no DELETE). A link is removed with its GECOL record by the foreign key cascade.
-- The reset plan is patched in place, once, and raises when the anchor is gone.
DO $$
DECLARE def text; anchor text := '    ''departments'', ''pmis_context_keys'','; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''gecol_pr_links''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one keep-list anchor to patch, found %', hits; END IF;
    EXECUTE replace(def, anchor, '    ''gecol_pr_links'',' || chr(10) || anchor);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION gecol_parity_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' AND public.app_ctx_get('via') IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT '{"enabled": false, "guard_approval": false, "version": 0}'::jsonb || coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'registers.gecol_parity'), '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_save_gecol_parity(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; kk text; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'registers.gecol_parity' FOR UPDATE;
  cur := public.gecol_parity_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'guard_approval') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'))); END IF;
    IF jsonb_typeof(p_config -> kk) <> 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || kk, 'invalid', 'true or false.'))); END IF;
  END LOOP;
  before := cur;
  after := jsonb_build_object('enabled', coalesce((p_config ->> 'enabled')::boolean, (cur ->> 'enabled')::boolean), 'guard_approval', coalesce((p_config ->> 'guard_approval')::boolean, (cur ->> 'guard_approval')::boolean), 'version', v + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('registers.gecol_parity', after, 'Grid power purchase requests like optical fiber (see migration 4224).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  -- Procurement refuses scope GECOL in manual entry (rules.refused_scopes, Q56). The master import reads the SAME key to route a GECOL PR-PO row to the GECOL register, so that key stays
  -- untouched. The switch writes rules.manual_scopes {"GECOL": true} instead; only the manual-entry check (reg_clean_data_base) reads it.
  IF (after ->> 'enabled')::boolean THEN
    UPDATE public.register_definitions SET rules = rules || jsonb_build_object('manual_scopes', coalesce(rules -> 'manual_scopes', '{}'::jsonb) || '{"GECOL": true}'::jsonb) WHERE register_key = 'procurement';
  ELSE
    UPDATE public.register_definitions SET rules = rules || jsonb_build_object('manual_scopes', coalesce(rules -> 'manual_scopes', '{}'::jsonb) - 'GECOL') WHERE register_key = 'procurement';
  END IF;
  PERFORM public.log_audit_write('gecol_parity_update', 'setting', 'registers.gecol_parity', before, after, btrim(p_reason));
  RETURN after;
END $$;

-- the requests of a site (scope GECOL), as hlc_pr_set does for HLC; GECOL has no HLC approval date, so a request counts when it is approved
CREATE OR REPLACE FUNCTION gecol_links_of(p_record uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(l.procurement_entity_id ORDER BY l.created_at, l.procurement_entity_id), ARRAY[]::uuid[]) FROM public.gecol_pr_links l WHERE l.gecol_record_id = p_record
$$;

CREATE OR REPLACE FUNCTION gecol_pr_set(p_site uuid, p_links uuid[]) RETURNS TABLE (entity_id uuid, record_id uuid, pr_no text, pr_date date, approved boolean, linked boolean, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH ent AS (
    SELECT r.entity_id, (array_agg(r.id ORDER BY r.version_no DESC))[1] AS latest_id, bool_or(r.submitted_at IS NOT NULL OR r.state = 'approved') AS submitted
    FROM public.register_records r
    WHERE r.register_key = 'procurement' AND r.site_id = p_site AND r.state <> 'voided' AND r.data ->> 'scope' = 'GECOL'
    GROUP BY r.entity_id
  )
  SELECT e.entity_id, coalesce(c.id, l.id), coalesce(c.data, l.data) ->> 'pr_no', (coalesce(c.data, l.data) ->> 'pr_date')::date,
         c.id IS NOT NULL, e.entity_id = ANY (coalesce(p_links, ARRAY[]::uuid[])), l.state
  FROM ent e
  JOIN public.register_records l ON l.id = e.latest_id
  LEFT JOIN public.register_records c ON c.entity_id = e.entity_id AND c.is_current AND c.state = 'approved' AND c.data ->> 'scope' = 'GECOL'
  WHERE NOT public.proc_order_cancelled(c.data ->> 'order_status')
    AND CASE WHEN cardinality(coalesce(p_links, ARRAY[]::uuid[])) > 0 THEN e.entity_id = ANY (p_links) ELSE e.submitted END
$$;

CREATE OR REPLACE FUNCTION gecol_pr_status(p_site uuid, p_links uuid[])
RETURNS TABLE (n integer, n_approved integer, complete boolean, last_record uuid, pr_list text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(*)::int, (count(*) FILTER (WHERE s.approved))::int, count(*) > 0 AND count(*) = count(*) FILTER (WHERE s.approved),
    (array_agg(s.record_id ORDER BY s.pr_date DESC NULLS LAST, s.record_id) FILTER (WHERE s.approved))[1],
    string_agg(s.pr_no, ', ' ORDER BY s.pr_date NULLS LAST, s.pr_no) FILTER (WHERE s.approved AND s.pr_no IS NOT NULL)
  FROM public.gecol_pr_set(p_site, p_links) s
$$;

-- G-B11: the derived link of a GECOL record in entry. One request: its record; several: the PR numbers, and the record only once all are approved.
-- A declared pick (G-B14 idea, for GECOL from the start) is kept while it names a request of the site's set and no request is named in the links table.
CREATE OR REPLACE FUNCTION reg_gecol_link_pr(p_new public.register_records, p_op text, p_old_state text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; links uuid[]; out jsonb := '{}'::jsonb; picked uuid;
BEGIN
  IF p_new.site_id IS NULL THEN RETURN p_new.data; END IF;
  IF NOT coalesce((public.gecol_parity_cfg() ->> 'enabled')::boolean, false) THEN RETURN p_new.data; END IF;
  IF NOT (p_new.state = 'entry' OR (p_op = 'UPDATE' AND p_old_state = 'entry')) THEN RETURN p_new.data; END IF;
  links := CASE WHEN p_op = 'INSERT' THEN ARRAY[]::uuid[] ELSE public.gecol_links_of(p_new.id) END;
  IF cardinality(links) = 0 AND p_op = 'INSERT' AND p_new.supersedes_id IS NOT NULL THEN links := public.gecol_links_of(p_new.supersedes_id); END IF;
  SELECT * INTO s FROM public.gecol_pr_status(p_new.site_id, links);
  IF s.n_approved > 0 THEN
    IF s.n = 1 THEN out := jsonb_build_object('procurement_record_id', s.last_record::text, 'pr_no', s.pr_list);
    ELSE
      out := jsonb_build_object('pr_no', s.pr_list);
      IF s.complete THEN out := out || jsonb_build_object('procurement_record_id', s.last_record::text); END IF;
    END IF;
  END IF;
  RETURN (p_new.data - 'procurement_record_id' - 'pr_no') || jsonb_strip_nulls(out);
END $$;

-- the trigger function reg_hlc_link_pr is patched in place (anchor checked) so the same trigger serves GECOL; the trigger gets a wider WHEN
DO $$
DECLARE def text; anchor text := 'BEGIN' || chr(10) || '  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;'; hits int;
BEGIN
  def := pg_get_functiondef('public.reg_hlc_link_pr()'::regprocedure);
  IF position('reg_gecol_link_pr' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'reg_hlc_link_pr: expected one anchor, found %', hits; END IF;
    EXECUTE replace(def, anchor, 'BEGIN' || chr(10) || '  IF NEW.register_key = ''gecol'' THEN' || chr(10) || '    NEW.data := public.reg_gecol_link_pr(NEW, TG_OP, CASE WHEN TG_OP = ''UPDATE'' THEN OLD.state END);' || chr(10) || '    RETURN NEW;' || chr(10) || '  END IF;' || chr(10) || '  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;');
  END IF;
END $$;
DROP TRIGGER IF EXISTS b_reg_hlc_link_pr ON register_records;
CREATE TRIGGER b_reg_hlc_link_pr BEFORE INSERT OR UPDATE ON register_records FOR EACH ROW WHEN (NEW.register_key IN ('hlc', 'gecol')) EXECUTE FUNCTION reg_hlc_link_pr();

-- folded into the existing copy trigger function (no new row trigger): hlc_pr_links_new_version fires for hlc only, so widen its WHEN and branch
DO $$
DECLARE def text; anchor text := 'BEGIN' || chr(10) || '  INSERT INTO public.hlc_pr_links'; hits int;
BEGIN
  def := pg_get_functiondef('public.hlc_pr_links_copy()'::regprocedure);
  IF position('gecol_pr_links' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'hlc_pr_links_copy: expected one anchor, found %', hits; END IF;
    EXECUTE replace(def, anchor, 'BEGIN' || chr(10) || '  IF NEW.register_key = ''gecol'' THEN' || chr(10) || '    INSERT INTO public.gecol_pr_links (gecol_record_id, procurement_entity_id, site_id, region_id, created_by)' || chr(10) || '    SELECT NEW.id, l.procurement_entity_id, NEW.site_id, NEW.region_id, NEW.created_by FROM public.gecol_pr_links l WHERE l.gecol_record_id = NEW.supersedes_id ON CONFLICT DO NOTHING;' || chr(10) || '    RETURN NULL;' || chr(10) || '  END IF;' || chr(10) || '  INSERT INTO public.hlc_pr_links');
  END IF;
END $$;
DROP TRIGGER IF EXISTS hlc_pr_links_new_version ON register_records;
CREATE TRIGGER hlc_pr_links_new_version AFTER INSERT ON register_records FOR EACH ROW
  WHEN (NEW.register_key IN ('hlc', 'gecol') AND NEW.supersedes_id IS NOT NULL) EXECUTE FUNCTION hlc_pr_links_copy();

CREATE OR REPLACE FUNCTION gecol_set_pr_links(p_record uuid, p_version integer, p_entities uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); r public.register_records%ROWTYPE; before uuid[]; e uuid; i int := 0; errs jsonb := '[]'::jsonb; ents uuid[];
BEGIN
  r := public.reg_lock(p_record, p_version);
  IF r.register_key <> 'gecol' THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.')); END IF;
  IF r.state <> 'entry' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The purchase requests are named while the record is in entry: create a new version to change an approved record.'));
  END IF;
  PERFORM public.reg_require_grant('gecol', r.region_id, 'edit');
  PERFORM public.reg_require_actor(p_record, 'entry', actor);
  ents := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_entities, ARRAY[]::uuid[])) x WHERE x IS NOT NULL);
  IF cardinality(ents) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/procurement_entity_ids', 'too_many', 'At most 20 purchase requests.')));
  END IF;
  FOREACH e IN ARRAY ents LOOP
    IF NOT EXISTS (SELECT 1 FROM public.register_records p WHERE p.entity_id = e AND p.register_key = 'procurement' AND p.site_id = r.site_id
                   AND p.state <> 'voided' AND p.data ->> 'scope' = 'GECOL') THEN
      errs := errs || public.reg_err_item('/procurement_entity_ids/' || i, 'not_gecol_pr', 'Not a GECOL purchase request (Procurement, scope GECOL) of this site.');
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.gecol_links_of(p_record);
  DELETE FROM public.gecol_pr_links WHERE gecol_record_id = p_record;
  INSERT INTO public.gecol_pr_links (gecol_record_id, procurement_entity_id, site_id, region_id, created_by)
  SELECT p_record, x, r.site_id, r.region_id, actor FROM unnest(ents) x;
  UPDATE public.register_records SET version = version + 1, updated_at = now() WHERE id = p_record;   -- re-derives the link (reg_hlc_link_pr)
  PERFORM public.log_audit_write('gecol_pr_links_set', 'register_record', p_record::text, jsonb_build_object('procurement_entity_ids', to_jsonb(before)),
    jsonb_build_object('procurement_entity_ids', to_jsonb(ents)), NULL, r.site_id, r.region_id);
  RETURN to_jsonb(ents);
END $$;

CREATE OR REPLACE FUNCTION gecol_pr_view(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; links uuid[]; s record; req jsonb; cand jsonb;
BEGIN
  SELECT * INTO r FROM public.register_records x WHERE x.id = p_record AND x.register_key = 'gecol' AND public.app_region_read(x.is_global, x.region_id);
  IF NOT FOUND OR r.site_id IS NULL THEN RETURN NULL; END IF;
  links := public.gecol_links_of(r.id);
  SELECT * INTO s FROM public.gecol_pr_status(r.site_id, links);
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('entity_id', x.entity_id, 'record_id', x.record_id, 'pr_no', x.pr_no, 'pr_date', x.pr_date,
           'approved', x.approved, 'state', x.state, 'linked', x.linked)) ORDER BY x.pr_date NULLS LAST, x.pr_no), '[]'::jsonb)
    INTO req FROM public.gecol_pr_set(r.site_id, links) x;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('entity_id', c.entity_id, 'record_id', c.id, 'pr_no', c.data ->> 'pr_no', 'pr_date', c.data ->> 'pr_date',
           'state', c.state, 'cancelled', public.proc_order_cancelled(c.data ->> 'order_status'), 'linked', c.entity_id = ANY (links))) ORDER BY c.data ->> 'pr_date', c.id), '[]'::jsonb)
    INTO cand
    FROM (SELECT DISTINCT ON (p.entity_id) p.* FROM public.register_records p
          WHERE p.register_key = 'procurement' AND p.site_id = r.site_id AND p.state <> 'voided' AND p.data ->> 'scope' = 'GECOL'
          ORDER BY p.entity_id, p.is_current DESC, p.version_no DESC) c;
  RETURN jsonb_build_object('enabled', coalesce((public.gecol_parity_cfg() ->> 'enabled')::boolean, false), 'linked_explicitly', cardinality(links) > 0,
    'complete', s.complete, 'required', s.n, 'approved', s.n_approved, 'items', req, 'candidates', cand);
END $$;

-- approval guard: folded into p4b_gecol_approval (existing BEFORE trigger), only while both switches are on and at least one request is required
CREATE OR REPLACE FUNCTION gecol_pr_guard(p_rec public.register_records) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.gecol_parity_cfg(); s record;
BEGIN
  IF NOT (coalesce((cfg ->> 'enabled')::boolean, false) AND coalesce((cfg ->> 'guard_approval')::boolean, false)) OR p_rec.site_id IS NULL THEN RETURN; END IF;
  SELECT * INTO s FROM public.gecol_pr_status(p_rec.site_id, public.gecol_links_of(p_rec.id));
  IF s.n > 0 AND NOT s.complete THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Every purchase request of this site must be approved first (' || s.n_approved || ' of ' || s.n || ').',
      'errors', public.reg_err_item('/procurement_record_id', 'gecol_pr_not_approved', 'Every purchase request of this site must be approved first (' || s.n_approved || ' of ' || s.n || ').')));
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := 'BEGIN' || chr(10) || '  IF party IS NULL THEN party := public.p4b_party_by_name(NEW.data ->> ''contractor''); END IF;'; hits int;
BEGIN
  def := pg_get_functiondef('public.p4b_gecol_approval()'::regprocedure);
  IF position('gecol_pr_guard' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'p4b_gecol_approval: expected one anchor, found %', hits; END IF;
    EXECUTE replace(def, anchor, 'BEGIN' || chr(10) || '  PERFORM public.gecol_pr_guard(NEW);' || chr(10) || '  IF party IS NULL THEN party := public.p4b_party_by_name(NEW.data ->> ''contractor''); END IF;');
  END IF;
END $$;

-- G-B12: the two gecol_* derive rules follow the declared link and fall back to the site (as hlc_*), only while they still hold the untouched 0363 values
DO $$
DECLARE cur jsonb; r jsonb; out jsonb := '[]'::jsonb; changed boolean := false;
BEGIN
  SELECT value INTO cur FROM public.settings WHERE key = 'derive.rules';
  IF cur IS NULL OR jsonb_typeof(cur -> 'rules') <> 'array' THEN RETURN; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(cur -> 'rules') LOOP
    IF r ->> 'key' IN ('gecol_procurement_contractor', 'gecol_procurement_pr_no') AND jsonb_typeof(r -> 'link_field') = 'null' AND (r ->> 'site_fallback') = 'false' THEN
      r := r || jsonb_build_object('link_field', 'procurement_record_id', 'site_fallback', true); changed := true;
    END IF;
    out := out || jsonb_build_array(r);
  END LOOP;
  IF changed THEN
    UPDATE public.settings SET value = jsonb_set(cur, '{rules}', out) || jsonb_build_object('version', coalesce((cur ->> 'version')::int, 0) + 1), updated_at = now() WHERE key = 'derive.rules';
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('derive_rules_gecol_link', 'setting', 'derive.rules', jsonb_build_object('rules', jsonb_build_array('gecol_procurement_contractor', 'gecol_procurement_pr_no'), 'link_field', 'procurement_record_id', 'site_fallback', true),
            'G-B12 (migration 4224): the grid power derive rules honor their link and fall back to the site, as the optical fiber rules do.');
  END IF;
END $$;

-- the manual-entry check skips the scopes the switch allowed (rules.manual_scopes); patched in place, anchor checked
DO $$
DECLARE def text; anchor text := 'SELECT dd.rules -> ''refused_scopes'' INTO refused FROM public.register_definitions dd WHERE dd.register_key = p_key;'; hits int;
BEGIN
  def := pg_get_functiondef('public.reg_clean_data_base(text, jsonb)'::regprocedure);
  IF position('manual_scopes' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'reg_clean_data_base: expected one refused_scopes anchor, found %', hits; END IF;
    EXECUTE replace(def, anchor, 'SELECT (dd.rules -> ''refused_scopes'') - ARRAY(SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(dd.rules -> ''manual_scopes'') = ''object'' THEN dd.rules -> ''manual_scopes'' ELSE ''{}''::jsonb END)) INTO refused FROM public.register_definitions dd WHERE dd.register_key = p_key;');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['gecol_parity_cfg()', 'admin_save_gecol_parity(jsonb,text,integer)', 'gecol_links_of(uuid)', 'gecol_pr_set(uuid,uuid[])', 'gecol_pr_status(uuid,uuid[])',
                           'reg_gecol_link_pr(register_records,text,text)', 'gecol_set_pr_links(uuid,integer,uuid[])', 'gecol_pr_view(uuid)', 'gecol_pr_guard(register_records)',
                           'reg_hlc_link_pr()', 'hlc_pr_links_copy()', 'p4b_gecol_approval()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['admin_save_gecol_parity(jsonb,text,integer)', 'gecol_set_pr_links(uuid,integer,uuid[])', 'gecol_pr_view(uuid)', 'gecol_parity_cfg()'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('gecol_pr_parity_applied', 'workflow', NULL, jsonb_build_object('setting', 'registers.gecol_parity', 'enabled', false),
        'G-B11/12/13 (migration 4224): grid power purchase request parity with optical fiber, switchable in Settings, seeded off.');
