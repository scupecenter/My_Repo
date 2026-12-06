-- 4036_lock_kinds_catalogue: gap LNK-39, the kinds of entity_locks are a catalogue, not four words fixed in a CHECK and in three functions.
-- Mirror: db/sql/4036_lock_kinds_catalogue.sql (kept identical to prisma/migrations/4036_lock_kinds_catalogue/migration.sql).
--   1. ent_lock_kinds(): the one list of lock kinds (kind, label, record lock yes/no, column lock yes/no, right). The four of 0565/0566 stay;
--      register_record (one record of a register) and site (one site) are added. A new kind is one more line here and one branch in ent_lock_require.
--   2. The fixed CHECKs on entity_locks / entity_column_locks.target_kind become a format check; the catalogue decides what is accepted
--      (ent_lock_require for record locks, ent_column_lock_set for column locks). Existing rows are valid under the new check.
--   3. ent_lock_require gains the two branches. register_record: the administer right of the record's register in its region. site: administer on
--      the module sites in the site's region. Unknown kind: refused through the catalogue, as before.
--   4. ent_column_lock_set reads the catalogue for the column flag (patched in place, idempotent). ent_lock_list labels the two new kinds.
--   5. ent_lock_row_guard + two triggers: a locked register record or site refuses an interactive change of the record itself (System Admin exempt,
--      background work without an actor is not stopped). Sites: only the identity columns (name, region, coordinates) are guarded, so progress and
--      roll-up writes on a locked site go on. Register records: any change except the version counter bookkeeping of the lock itself.
--   6. ent_lock_kinds_state(): read door for the Settings list (the catalogue with the number of open locks per kind).
-- No table, no grant, no role, no permission key, no setting key. Defaults: no lock exists, so nothing changes until someone locks.

ALTER TABLE entity_locks DROP CONSTRAINT IF EXISTS entity_locks_target_kind_check;
ALTER TABLE entity_locks ADD CONSTRAINT entity_locks_target_kind_check CHECK (target_kind ~ '^[a-z][a-z_]{1,39}$');
ALTER TABLE entity_column_locks DROP CONSTRAINT IF EXISTS entity_column_locks_target_kind_check;
ALTER TABLE entity_column_locks ADD CONSTRAINT entity_column_locks_target_kind_check CHECK (target_kind ~ '^[a-z][a-z_]{1,39}$');

CREATE OR REPLACE FUNCTION ent_lock_kinds() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('kind', 'wh_item',          'label_en', 'Warehouse item',   'record', true, 'column', true,  'right', 'warehouse_items administer, all regions'),
    jsonb_build_object('kind', 'wh_movement',      'label_en', 'Warehouse movement','record', true, 'column', true,  'right', 'warehouse register administer, movement region'),
    jsonb_build_object('kind', 'daily_plan',       'label_en', 'Daily plan',       'record', true, 'column', false, 'right', 'Daily Plan administer, plan region'),
    jsonb_build_object('kind', 'daily_plan_row',   'label_en', 'Daily plan row',   'record', true, 'column', true,  'right', 'Daily Plan administer, row region'),
    jsonb_build_object('kind', 'register_record',  'label_en', 'Register record',  'record', true, 'column', false, 'right', 'register administer, record region'),
    jsonb_build_object('kind', 'site',             'label_en', 'Site',             'record', true, 'column', false, 'right', 'sites administer, site region'))
$$;

CREATE OR REPLACE FUNCTION ent_lock_require(p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); reg int; rkey text; regs int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.ent_lock_kinds()) k WHERE k ->> 'kind' = p_kind AND (k ->> 'record')::boolean) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock target.')));
  END IF;
  IF p_kind = 'wh_item' THEN
    IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = p_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist.')); END IF;
    IF public.wf_actor_regions('warehouse_items', 'administer') IS NOT NULL THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'An item lock needs administer on the item master in all regions.'));
    END IF;
  ELSIF p_kind = 'wh_movement' THEN
    SELECT m.region_id INTO reg FROM public.wh_movements m WHERE m.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The movement does not exist.')); END IF;
    PERFORM public.reg_require_grant('warehouse', reg, 'administer');
  ELSIF p_kind = 'daily_plan' THEN
    SELECT p.region_id INTO reg FROM public.daily_plans p WHERE p.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The plan does not exist.')); END IF;
    IF NOT public.dp_right(actor, reg, 'administer') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need administer on the Daily Plan in this region.')); END IF;
  ELSIF p_kind = 'daily_plan_row' THEN
    SELECT r.region_id INTO reg FROM public.daily_plan_rows r WHERE r.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The row does not exist.')); END IF;
    IF NOT public.dp_right(actor, reg, 'administer') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need administer on the Daily Plan in this region.')); END IF;
  ELSIF p_kind = 'register_record' THEN
    SELECT r.register_key, r.region_id INTO rkey, reg FROM public.register_records r WHERE r.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist.')); END IF;
    PERFORM public.reg_require_grant(rkey, reg, 'administer');
  ELSIF p_kind = 'site' THEN
    SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
    regs := public.wf_actor_regions('sites', 'administer');
    IF NOT (regs IS NULL OR reg = ANY (regs)) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A site lock needs administer on sites in the region of the site.'));
    END IF;
  END IF;
END $$;

-- ent_column_lock_set: the kind check reads the catalogue (the 0565 text is the base; idempotent)
DO $$
DECLARE def text; old text := 'IF p_kind NOT IN (''wh_item'', ''wh_movement'', ''daily_plan_row'') THEN';
        new text := 'IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.ent_lock_kinds()) k WHERE k ->> ''kind'' = p_kind AND (k ->> ''column'')::boolean) THEN';
BEGIN
  def := pg_get_functiondef('public.ent_column_lock_set(text,text,boolean,text)'::regprocedure);
  IF position('ent_lock_kinds' IN def) = 0 THEN
    IF position(old IN def) = 0 THEN RAISE EXCEPTION 'ent_column_lock_set: anchor not found'; END IF;
    EXECUTE replace(def, old, new);
  END IF;
END $$;

-- ent_lock_list: labels for the two new kinds (the whole function, 0565 text plus two WHEN branches)
CREATE OR REPLACE FUNCTION ent_lock_list(p_kind text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'records', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.locked_at DESC) FROM (
      SELECT l.id::text AS id, l.target_kind AS kind, l.target_id::text AS target_id, l.reason, l.locked_at::text AS locked_at, u.display_name AS locked_by,
        CASE l.target_kind WHEN 'wh_item' THEN (SELECT i.item_code FROM public.warehouse_items i WHERE i.id = l.target_id)
          WHEN 'wh_movement' THEN (SELECT m.doc_no FROM public.wh_movements m WHERE m.id = l.target_id)
          WHEN 'daily_plan' THEN (SELECT p.plan_date::text FROM public.daily_plans p WHERE p.id = l.target_id)
          WHEN 'daily_plan_row' THEN (SELECT p.plan_date::text FROM public.daily_plan_rows r JOIN public.daily_plans p ON p.id = r.plan_id WHERE r.id = l.target_id)
          WHEN 'register_record' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'site' THEN (SELECT s.site_code FROM public.sites s WHERE s.id = l.target_id) END AS label
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
      WHERE l.unlocked_at IS NULL AND (p_kind IS NULL OR l.target_kind = p_kind) ORDER BY l.locked_at DESC LIMIT 500) x), '[]'::jsonb),
    'columns', coalesce((SELECT jsonb_agg(to_jsonb(y) ORDER BY y.locked_at DESC) FROM (
      SELECT c.id::text AS id, c.target_kind AS kind, c.field_code AS field, c.reason, c.locked_at::text AS locked_at, u.display_name AS locked_by
      FROM public.entity_column_locks c LEFT JOIN public.users u ON u.id = c.locked_by
      WHERE c.unlocked_at IS NULL AND (p_kind IS NULL OR c.target_kind = p_kind) ORDER BY c.locked_at DESC LIMIT 500) y), '[]'::jsonb))
$$;

-- The Settings list: the catalogue with the open locks per kind (record and column). Any signed-in person may read the catalogue; counts are plain numbers.
CREATE OR REPLACE FUNCTION ent_lock_kinds_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(k || jsonb_build_object(
    'open_records', (SELECT count(*) FROM public.entity_locks l WHERE l.target_kind = k ->> 'kind' AND l.unlocked_at IS NULL),
    'open_columns', (SELECT count(*) FROM public.entity_column_locks c WHERE c.target_kind = k ->> 'kind' AND c.unlocked_at IS NULL))), '[]'::jsonb)
  FROM jsonb_array_elements(public.ent_lock_kinds()) k WHERE public.app_actor() IS NOT NULL
$$;

-- The guard of the two new kinds: an interactive change of a locked record is refused (403 register_locked); System Admin exempt, no actor = background, passes.
CREATE OR REPLACE FUNCTION ent_lock_row_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RETURN NEW; END IF;
  PERFORM public.ent_lock_check(TG_ARGV[0], OLD.id, NULL);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_ent_lock_register_record ON register_records;
CREATE TRIGGER b_ent_lock_register_record BEFORE UPDATE ON register_records FOR EACH ROW
  WHEN (OLD.data IS DISTINCT FROM NEW.data OR OLD.custom IS DISTINCT FROM NEW.custom OR OLD.state IS DISTINCT FROM NEW.state)
  EXECUTE FUNCTION ent_lock_row_guard('register_record');
DROP TRIGGER IF EXISTS b_ent_lock_site ON sites;
CREATE TRIGGER b_ent_lock_site BEFORE UPDATE OF name, region_id, latitude, longitude ON sites FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.region_id IS DISTINCT FROM NEW.region_id OR OLD.latitude IS DISTINCT FROM NEW.latitude OR OLD.longitude IS DISTINCT FROM NEW.longitude)
  EXECUTE FUNCTION ent_lock_row_guard('site');

DO $$
BEGIN
  ALTER FUNCTION ent_lock_kinds() OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_kinds_state() OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_row_guard() OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_require(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_list(text) OWNER TO pmis_definer;
  ALTER FUNCTION ent_column_lock_set(text, text, boolean, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION ent_lock_kinds(), ent_lock_kinds_state(), ent_lock_row_guard() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION ent_lock_kinds(), ent_lock_kinds_state(), ent_lock_row_guard() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ent_lock_kinds(), ent_lock_kinds_state() TO pmis_app;
  END IF;
END $$;
