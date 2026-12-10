-- 4226_hlc_declared_link: G-B14, optical fiber (HLC) declared link versus auto-derivation. Mirror: apps/api/prisma/migrations/4226_hlc_declared_link/migration.sql (byte-identical). SAFE TO REPEAT. Additive.
--
-- Today reg_hlc_link_pr() rewrites procurement_record_id on every entry write, so the pick made in the register_link_options picker is thrown away.
-- SWITCH registers.hlc_declared_link {enabled, version}, seeded OFF, changed only through admin_save_hlc_declared_link (reason, If-Match, audit; guarded key).
-- ON: when an entry write CHANGES procurement_record_id to an approved HLC request of the same site, the pick stays, pr_no and hlc_approval_date follow that request, and the record's request list
--     becomes that one request (hlc_pr_links), so the next write derives the same value. A value the system itself derived is never taken for a pick (the change is compared with the previous version).
--     A pick that is not an approved HLC request of the site is ignored and the derivation runs as before. Several requests stay possible through gecol/hlc set-links (PUT purchase-requests).
-- OFF: nothing changes. No new row trigger: reg_hlc_link_pr() and hlc_pr_links_copy() are patched in place (anchors checked), the copy trigger gets a wider WHEN.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('registers.hlc_declared_link', '{"enabled": false, "version": 0}'::jsonb,
        'Optical fiber: a request picked by hand on the record stays instead of being overwritten by the derived value (see migration 4226).', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_hlc_declared_link ON settings;
DROP TRIGGER IF EXISTS b_settings_hlc_declared_link_update ON settings;
DROP TRIGGER IF EXISTS b_settings_hlc_declared_link_delete ON settings;
CREATE TRIGGER b_settings_hlc_declared_link BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'registers.hlc_declared_link') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_hlc_declared_link_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.hlc_declared_link' OR NEW.key = 'registers.hlc_declared_link') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_hlc_declared_link_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.hlc_declared_link') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION hlc_declared_link_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' AND public.app_ctx_get('via') IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT '{"enabled": false, "version": 0}'::jsonb || coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'registers.hlc_declared_link'), '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_save_hlc_declared_link(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; kk text; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'registers.hlc_declared_link' FOR UPDATE;
  cur := public.hlc_declared_link_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk <> 'enabled' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'))); END IF;
    IF jsonb_typeof(p_config -> kk) <> 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || kk, 'invalid', 'true or false.'))); END IF;
  END LOOP;
  before := cur;
  after := jsonb_build_object('enabled', coalesce((p_config ->> 'enabled')::boolean, (cur ->> 'enabled')::boolean), 'version', v + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('registers.hlc_declared_link', after, 'Optical fiber declared request link (see migration 4226).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('hlc_declared_link_update', 'setting', 'registers.hlc_declared_link', before, after, btrim(p_reason));
  RETURN after;
END $$;

-- the approved HLC request a picked record id stands for (its entity's current approved version), or no row
CREATE OR REPLACE FUNCTION hlc_declared_pick(p_site uuid, p_pick text) RETURNS TABLE(entity_id uuid, record_id uuid, pr_no text, hlc_approval_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.entity_id, s.record_id, s.pr_no, s.hlc_approval_date
  FROM public.register_records r, LATERAL public.hlc_pr_set(p_site, ARRAY[r.entity_id]) s
  WHERE p_pick ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND r.id = p_pick::uuid AND r.register_key = 'procurement' AND r.site_id = p_site AND s.approved
$$;

-- reg_hlc_link_pr: the declared pick (anchored, idempotent)
DO $$
DECLARE def text; a1 text := 'DECLARE s record; links uuid[];'; a2 text := '  links := CASE WHEN TG_OP = ''INSERT'''; hits int; code text;
BEGIN
  def := pg_get_functiondef('public.reg_hlc_link_pr()'::regprocedure);
  IF position('hlc_declared_pick' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, a1, ''))) / length(a1);
    IF hits <> 1 THEN RAISE EXCEPTION 'reg_hlc_link_pr: declare anchor found % times', hits; END IF;
    hits := (length(def) - length(replace(def, a2, ''))) / length(a2);
    IF hits <> 1 THEN RAISE EXCEPTION 'reg_hlc_link_pr: body anchor found % times', hits; END IF;
    code := $p$  IF NEW.register_key = 'hlc' AND coalesce((public.hlc_declared_link_cfg() ->> 'enabled')::boolean, false) AND NEW.data ->> 'procurement_record_id' IS NOT NULL THEN
    dprev := CASE WHEN TG_OP = 'UPDATE' THEN OLD.data ->> 'procurement_record_id' ELSE (SELECT p.data ->> 'procurement_record_id' FROM public.register_records p WHERE p.id = NEW.supersedes_id) END;
    IF NEW.data ->> 'procurement_record_id' IS DISTINCT FROM dprev THEN
      SELECT * INTO dp FROM public.hlc_declared_pick(NEW.site_id, NEW.data ->> 'procurement_record_id');
      IF FOUND THEN
        IF TG_OP = 'UPDATE' THEN
          DELETE FROM public.hlc_pr_links WHERE hlc_record_id = NEW.id;
          INSERT INTO public.hlc_pr_links (hlc_record_id, procurement_entity_id, site_id, region_id, created_by) VALUES (NEW.id, dp.entity_id, NEW.site_id, NEW.region_id, NEW.created_by);
        ELSE
          PERFORM set_config('app.hlc_declared', NEW.id::text, true);   -- hlc_pr_links_copy (after insert) writes the link
        END IF;
        NEW.data := (NEW.data - 'procurement_record_id' - 'pr_no' - 'hlc_approval_date') || jsonb_strip_nulls(jsonb_build_object('procurement_record_id', dp.record_id::text, 'pr_no', dp.pr_no, 'hlc_approval_date', dp.hlc_approval_date::text));
        RETURN NEW;
      END IF;
    END IF;
  END IF;
$p$;
    def := replace(def, a1, 'DECLARE dp record; dprev text; s record; links uuid[];');
    EXECUTE replace(def, a2, code || a2);
  END IF;
END $$;

-- hlc_pr_links_copy: after a new version/insert, write the link of a declared pick (anchored, idempotent)
DO $$
DECLARE def text; a text := '  ON CONFLICT DO NOTHING;' || chr(10) || '  RETURN NULL;' || chr(10) || 'END'; hits int; code text; wf text;
BEGIN
  def := pg_get_functiondef('public.hlc_pr_links_copy()'::regprocedure);
  IF position('app.hlc_declared' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, a, ''))) / length(a);
    IF hits <> 1 THEN RAISE EXCEPTION 'hlc_pr_links_copy: anchor found % times', hits; END IF;
    code := '  ON CONFLICT DO NOTHING;' || chr(10) || $p$  IF current_setting('app.hlc_declared', true) = NEW.id::text THEN
    DELETE FROM public.hlc_pr_links WHERE hlc_record_id = NEW.id;
    INSERT INTO public.hlc_pr_links (hlc_record_id, procurement_entity_id, site_id, region_id, created_by)
    SELECT NEW.id, d.entity_id, NEW.site_id, NEW.region_id, NEW.created_by FROM public.hlc_declared_pick(NEW.site_id, NEW.data ->> 'procurement_record_id') d;
    PERFORM set_config('app.hlc_declared', '', true);
  END IF;
  RETURN NULL;
END$p$;
    EXECUTE replace(def, a, code);
  END IF;
END $$;

-- the copy trigger also fires for a fresh HLC insert that carries a pick (the GECOL branch stays only when 4224 is applied)
DO $$
DECLARE keys text := CASE WHEN position('gecol_pr_links' IN pg_get_functiondef('public.hlc_pr_links_copy()'::regprocedure)) > 0 THEN '''hlc'', ''gecol''' ELSE '''hlc''' END;
BEGIN
  DROP TRIGGER IF EXISTS hlc_pr_links_new_version ON register_records;
  EXECUTE 'CREATE OR REPLACE TRIGGER hlc_pr_links_new_version AFTER INSERT ON register_records FOR EACH ROW WHEN (NEW.register_key IN (' || keys || ') AND (NEW.supersedes_id IS NOT NULL OR (NEW.register_key = ''hlc'' AND NEW.data ? ''procurement_record_id''))) EXECUTE FUNCTION hlc_pr_links_copy()';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['hlc_declared_link_cfg()', 'admin_save_hlc_declared_link(jsonb,text,integer)', 'hlc_declared_pick(uuid,text)', 'reg_hlc_link_pr()', 'hlc_pr_links_copy()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['hlc_declared_link_cfg()', 'admin_save_hlc_declared_link(jsonb,text,integer)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('hlc_declared_link_applied', 'workflow', NULL, jsonb_build_object('setting', 'registers.hlc_declared_link', 'enabled', false),
        'G-B14 (migration 4226): an optical fiber record keeps the request picked by hand, switchable in Settings, seeded off.');
