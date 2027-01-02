-- 202701021324_report2_relationships_integrity (Report 2: R2-R7, R9-R11, opportunity 6)
-- Mirror: db/sql/202701021324_report2_relationships_integrity.sql (kept byte-identical).
-- Additive. Enforcement that could refuse old data is behind settings defaulting OFF, with
-- orphan reports so an admin can clean then switch on (same pattern as register_links enforce).
-- R2 contractor deactivate/reactivate door (reason, audit, open-work guard).
-- R3 hlc_pr_links: composite site FK (NOT VALID) + trigger that the procurement entity exists;
--    a true FK is impossible (entity_id is not unique: one row per version).
-- R4 GECOL contractor: trigger validates data.contractor_party against external_parties while
--    relationships.enforce_gecol_contractor is on (the register_links row in #3026 is a hint).
-- R5 one-way relationships: direction/reciprocal columns + reciprocity report + declare door.
-- R6 record links hardcoded VALUES: the default link catalogue moves to a table; the seed door
--    reads the table, so adding a default link is data, not a code VALUES list.
-- R7 cancel: voiding a record notifies creator/ball holder and linked-record owners (record_cancelled, outbound kind in
--    9110) while relationships.cancel_notify is on; orphan report door.
-- R9 record site/task auto-link: a record with a task but no site inherits the task site/region.
-- R10 user deactivate reassign: admin door moving open ball-in-court work to another active user
--    (complements #3105 return-claims; this is the named-successor path), reason + audit.
-- R11 site_weather FK to sites (NOT VALID: new rows enforced, old cache rows not refused).
-- Opportunity 6 lifecycle sync: opt-in trigger clearing ball-in-court on void + sync report.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at) VALUES
  ('relationships.enforce_gecol_contractor', 'false'::jsonb, 'Report2 R4: refuse a GECOL contractor_party that is not an external party. Off until the orphan report is clean.', now()),
  ('relationships.cancel_notify', 'true'::jsonb, 'Report2 R7: notify creator/ball holder when a record is voided (record_cancelled).', now()),
  ('relationships.lifecycle_sync', 'false'::jsonb, 'Report2 opportunity 6: on void, clear ball-in-court of the record and its task. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

-- R11 --------------------------------------------------------------------
DO $$ BEGIN
  IF to_regclass('public.site_weather') IS NOT NULL AND NOT EXISTS
     (SELECT 1 FROM pg_constraint WHERE conname = 'site_weather_site_fk') THEN
    ALTER TABLE site_weather ADD CONSTRAINT site_weather_site_fk
      FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE NOT VALID;
  END IF;
END $$;

-- R3 ---------------------------------------------------------------------
DO $$ BEGIN
  IF to_regclass('public.hlc_pr_links') IS NOT NULL AND NOT EXISTS
     (SELECT 1 FROM pg_constraint WHERE conname = 'hlc_pr_links_site_fk') THEN
    ALTER TABLE hlc_pr_links ADD CONSTRAINT hlc_pr_links_site_fk
      FOREIGN KEY (site_id, region_id) REFERENCES sites (id, region_id) ON DELETE RESTRICT NOT VALID;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION hlc_pr_link_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.register_records r
                  WHERE r.entity_id = NEW.procurement_entity_id AND r.register_key = 'procurement') THEN
    RAISE EXCEPTION 'hlc_pr_links: procurement entity % does not exist', NEW.procurement_entity_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.hlc_pr_links') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS hlc_pr_link_check ON hlc_pr_links;
    CREATE TRIGGER hlc_pr_link_check BEFORE INSERT OR UPDATE OF procurement_entity_id ON hlc_pr_links
      FOR EACH ROW EXECUTE FUNCTION hlc_pr_link_check();
  END IF;
END $$;

-- R2 ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_set_contractor_active(p_party uuid, p_active boolean, p_reason text,
  p_force boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur record; open_n integer;
BEGIN
  PERFORM public.arc19_caller_check('admin_set_contractor_active');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT id, name, is_active INTO cur FROM public.external_parties WHERE id = p_party FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'contractor not found' USING ERRCODE = 'no_data_found'; END IF;
  SELECT count(*) INTO open_n FROM public.register_records
   WHERE external_party_id = p_party AND state IN ('entry', 'in_review', 'in_approval');
  IF NOT p_active AND open_n > 0 AND NOT coalesce(p_force, false) THEN
    RAISE EXCEPTION 'contractor has % open record(s); pass force to deactivate anyway', open_n
      USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.external_parties SET is_active = p_active WHERE id = p_party;
  PERFORM public.log_audit_write(CASE WHEN p_active THEN 'contractor_reactivated' ELSE 'contractor_deactivated' END,
    'external_party', p_party::text, jsonb_build_object('is_active', cur.is_active),
    jsonb_build_object('is_active', p_active, 'open_records', open_n), btrim(p_reason));
  RETURN jsonb_build_object('id', p_party, 'is_active', p_active, 'open_records', open_n);
END $$;

-- R4 ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION gecol_contractor_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := NEW.data ->> 'contractor_party';
BEGIN
  IF NEW.register_key = 'gecol' AND coalesce(v, '') <> ''
     AND coalesce((SELECT value #>> '{}' FROM public.settings
                    WHERE key = 'relationships.enforce_gecol_contractor'), 'false') = 'true'
     AND NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id::text = v) THEN
    RAISE EXCEPTION 'gecol contractor_party % is not an external party', v
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gecol_contractor_check ON register_records;
CREATE TRIGGER gecol_contractor_check BEFORE INSERT OR UPDATE OF data ON register_records
  FOR EACH ROW EXECUTE FUNCTION gecol_contractor_check();

-- R5 + R6 ----------------------------------------------------------------
ALTER TABLE register_links ADD COLUMN IF NOT EXISTS direction text NOT NULL DEFAULT 'one_way'
  CHECK (direction IN ('one_way', 'two_way'));
ALTER TABLE register_links ADD COLUMN IF NOT EXISTS reciprocal_field text;

CREATE TABLE IF NOT EXISTS register_link_catalogue (
  register_key text NOT NULL, field_code text NOT NULL, target_register text NOT NULL,
  target_record_type text, same_site boolean NOT NULL DEFAULT false,
  label_fields text[] NOT NULL DEFAULT ARRAY['code', 'name']::text[],
  enforce boolean NOT NULL DEFAULT false, sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (register_key, field_code)
);
REVOKE ALL ON register_link_catalogue FROM PUBLIC;
ALTER TABLE register_link_catalogue ENABLE ROW LEVEL SECURITY;
ALTER TABLE register_link_catalogue FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS register_link_catalogue_definer ON register_link_catalogue;
CREATE POLICY register_link_catalogue_definer ON register_link_catalogue FOR ALL TO sham_definer USING (true) WITH CHECK (true);
INSERT INTO register_link_catalogue SELECT register_key, field_code, target_register, target_record_type,
  same_site, label_fields, enforce, sort_order FROM register_links
ON CONFLICT (register_key, field_code) DO NOTHING;

CREATE OR REPLACE FUNCTION register_links_seed_defaults() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.arc19_caller_check('register_links_seed_defaults');
  INSERT INTO public.register_links (register_key, field_code, target_register, target_record_type,
    same_site, label_fields, enforce, sort_order)
  SELECT c.register_key, c.field_code, c.target_register, c.target_record_type, c.same_site,
         c.label_fields, c.enforce, c.sort_order
  FROM public.register_link_catalogue c
  WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = c.register_key)
    AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = c.target_register)
  ON CONFLICT (register_key, field_code) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION register_link_reciprocity_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'one_way', coalesce((SELECT jsonb_agg(jsonb_build_object('register', register_key, 'field', field_code,
        'target', target_register) ORDER BY register_key, field_code)
      FROM public.register_links WHERE is_active AND direction = 'one_way'), '[]'::jsonb),
    'two_way', (SELECT count(*) FROM public.register_links WHERE is_active AND direction = 'two_way'));
END $$;

CREATE OR REPLACE FUNCTION admin_declare_reciprocal_link(p_register text, p_field text,
  p_reciprocal_field text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k record;
BEGIN
  PERFORM public.arc19_caller_check('admin_declare_reciprocal_link');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO k FROM public.register_links WHERE register_key = p_register AND field_code = p_field;
  IF NOT FOUND THEN RAISE EXCEPTION 'link not found' USING ERRCODE = 'no_data_found'; END IF;
  INSERT INTO public.register_links (register_key, field_code, target_register, same_site, enforce,
    sort_order, direction, reciprocal_field)
  VALUES (k.target_register, p_reciprocal_field, k.register_key, k.same_site, false, k.sort_order, 'two_way', p_field)
  ON CONFLICT (register_key, field_code) DO UPDATE SET direction = 'two_way', reciprocal_field = EXCLUDED.reciprocal_field;
  UPDATE public.register_links SET direction = 'two_way', reciprocal_field = p_reciprocal_field
   WHERE register_key = p_register AND field_code = p_field;
  PERFORM public.log_audit_write('register_link_reciprocal', 'register_link', p_register || '.' || p_field,
    NULL, jsonb_build_object('reciprocal_field', p_reciprocal_field), btrim(p_reason));
  RETURN public.register_link_reciprocity_json();
END $$;

-- R7 + opportunity 6 ------------------------------------------------------
CREATE OR REPLACE FUNCTION record_cancel_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rcpts uuid[];
BEGIN
  PERFORM public.arc19_caller_check('record_cancel_notify');
  IF NEW.state = 'voided' AND OLD.state <> 'voided' THEN
    IF coalesce((SELECT value #>> '{}' FROM public.settings WHERE key = 'relationships.cancel_notify'), 'true') = 'true' THEN
      -- creator/ball holder plus owners of records linked to/from the cancelled record (declared links)
      SELECT array_agg(DISTINCT u) INTO rcpts FROM (
        SELECT unnest(ARRAY[NEW.created_by, OLD.ball_in_court_user_id]) AS u
        UNION
        SELECT x.created_by FROM public.register_records x
          JOIN public.register_links k ON k.is_active AND k.register_key = x.register_key
         WHERE x.is_current AND x.state <> 'voided'
           AND k.target_register = NEW.register_key
           AND x.data ->> k.field_code IN (NEW.id::text, NEW.entity_id::text)
        UNION
        SELECT x.ball_in_court_user_id FROM public.register_records x
          JOIN public.register_links k ON k.is_active AND k.register_key = x.register_key
         WHERE x.is_current AND x.state <> 'voided'
           AND k.target_register = NEW.register_key
           AND x.data ->> k.field_code IN (NEW.id::text, NEW.entity_id::text)
        UNION
        SELECT x.created_by FROM public.register_links k
          JOIN public.register_records x ON x.register_key = k.target_register AND x.is_current AND x.state <> 'voided'
           AND (x.id::text = NEW.data ->> k.field_code OR x.entity_id::text = NEW.data ->> k.field_code)
         WHERE k.is_active AND k.register_key = NEW.register_key AND coalesce(NEW.data ->> k.field_code, '') <> ''
        UNION
        SELECT x.ball_in_court_user_id FROM public.register_links k
          JOIN public.register_records x ON x.register_key = k.target_register AND x.is_current AND x.state <> 'voided'
           AND (x.id::text = NEW.data ->> k.field_code OR x.entity_id::text = NEW.data ->> k.field_code)
         WHERE k.is_active AND k.register_key = NEW.register_key AND coalesce(NEW.data ->> k.field_code, '') <> ''
      ) s WHERE u IS NOT NULL;
      IF rcpts IS NOT NULL THEN
        PERFORM public.notify('record_cancelled', 'register_record', NEW.id, rcpts,
          'Record cancelled / تم إلغاء سجل', NEW.void_reason, NULL);
      END IF;
    END IF;
    IF coalesce((SELECT value #>> '{}' FROM public.settings WHERE key = 'relationships.lifecycle_sync'), 'false') = 'true' THEN
      UPDATE public.register_records SET ball_in_court_user_id = NULL WHERE id = NEW.id;
      IF NEW.task_id IS NOT NULL AND coalesce((SELECT value #>> '{}' FROM public.settings
          WHERE key = 'relationships.lifecycle_sync_task'), 'false') = 'true' THEN
        UPDATE public.task_instances SET ball_in_court_user_id = NULL WHERE id = NEW.task_id;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS record_cancel_notify ON register_records;
CREATE TRIGGER record_cancel_notify AFTER UPDATE OF state ON register_records
  FOR EACH ROW EXECUTE FUNCTION record_cancel_notify();

CREATE OR REPLACE FUNCTION relationship_orphans_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'hlc_pr_links_bad_entity', (SELECT count(*) FROM public.hlc_pr_links l WHERE NOT EXISTS
      (SELECT 1 FROM public.register_records r WHERE r.entity_id = l.procurement_entity_id
        AND r.register_key = 'procurement')),
    'site_weather_bad_site', (SELECT count(*) FROM public.site_weather w WHERE NOT EXISTS
      (SELECT 1 FROM public.sites s WHERE s.id = w.site_id)),
    'gecol_bad_contractor', (SELECT count(*) FROM public.register_records r
      WHERE r.register_key = 'gecol' AND coalesce(r.data ->> 'contractor_party', '') <> ''
        AND NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id::text = r.data ->> 'contractor_party')),
    'declared_links', coalesce((SELECT jsonb_agg(jsonb_build_object('register', k.register_key, 'field', k.field_code,
        'orphans', (SELECT count(*) FROM public.register_records r WHERE r.register_key = k.register_key AND r.is_current
          AND coalesce(r.data ->> k.field_code, '') <> ''
          AND NOT EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = k.target_register
            AND t.is_current AND (t.id::text = r.data ->> k.field_code OR t.entity_id::text = r.data ->> k.field_code))))
        ORDER BY k.register_key, k.field_code) FROM public.register_links k WHERE k.is_active), '[]'::jsonb));
END $$;

-- R9 ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION record_site_task_autolink() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t record;
BEGIN
  IF NEW.task_id IS NOT NULL AND NEW.site_id IS NULL AND NOT NEW.is_global THEN
    SELECT site_id, region_id INTO t FROM public.task_instances WHERE id = NEW.task_id;
    IF FOUND THEN NEW.site_id := t.site_id; NEW.region_id := t.region_id; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS record_site_task_autolink ON register_records;
CREATE TRIGGER record_site_task_autolink BEFORE INSERT OR UPDATE OF task_id, site_id ON register_records
  FOR EACH ROW EXECUTE FUNCTION record_site_task_autolink();

-- R10 --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_reassign_user_work(p_from uuid, p_to uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nt integer; nr integer;
BEGIN
  PERFORM public.arc19_caller_check('admin_reassign_user_work');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_from = p_to OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_to AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'successor must be another existing user' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.task_instances SET ball_in_court_user_id = p_to
   WHERE ball_in_court_user_id = p_from AND state IN ('open', 'entry', 'in_review', 'in_approval');
  GET DIAGNOSTICS nt = ROW_COUNT;
  UPDATE public.register_records SET ball_in_court_user_id = p_to
   WHERE ball_in_court_user_id = p_from AND state IN ('entry', 'in_review', 'in_approval');
  GET DIAGNOSTICS nr = ROW_COUNT;
  PERFORM public.log_audit_write('user_work_reassigned', 'user', p_from::text, NULL,
    jsonb_build_object('to', p_to, 'tasks', nt, 'records', nr), btrim(p_reason));
  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'tasks', nt, 'records', nr);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['hlc_pr_link_check()', 'admin_set_contractor_active(uuid,boolean,text,boolean)',
    'gecol_contractor_check()', 'register_links_seed_defaults()', 'register_link_reciprocity_json()',
    'admin_declare_reciprocal_link(text,text,text,text)', 'record_cancel_notify()',
    'relationship_orphans_json()', 'record_site_task_autolink()', 'admin_reassign_user_work(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  ALTER TABLE register_link_catalogue OWNER TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_contractor_active(uuid, boolean, text, boolean),
      register_links_seed_defaults(), register_link_reciprocity_json(),
      admin_declare_reciprocal_link(text, text, text, text), relationship_orphans_json(),
      admin_reassign_user_work(uuid, uuid, text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.register_link_catalogue TO sham_reset_owner;
  END IF;
END $$;

DO $$
DECLARE def text; marker text := '''local_credentials'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('register_link_catalogue' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no local_credentials row to patch'; END IF;
    EXECUTE replace(def, marker, marker || ' ''register_link_catalogue'',');
  END IF;
END $$;

-- Report2 R API/UI/hooks (same carrier): settings screen doors, contractor lifecycle with
-- notify/reassign, user reassign incl. approval voters, reciprocal value-sync proposals on
-- write (proposal only: an approved/current target is never written in place), FK validate
-- door/report, lifecycle propagation switches (default OFF) and the link-proposals count.
INSERT INTO settings (key, value, description, updated_at) VALUES
  ('relationships.lifecycle_sync_contractor', 'false'::jsonb, 'Report2: contractor deactivation also notifies owners of records linked to its open work. Off by default.', now()),
  ('relationships.lifecycle_sync_user', 'false'::jsonb, 'Report2: user work reassignment also notifies the successor and affected holders. Off by default.', now()),
  ('relationships.lifecycle_sync_task', 'false'::jsonb, 'Report2: record void lifecycle sync also clears the linked task ball-in-court. Off by default.', now()),
  ('relationships.reciprocal_proposals', 'true'::jsonb, 'Report2 R5: writing a two-way link proposes the reciprocal value on the target (never writes it in place).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION relationships_setting(p_key text, p_default boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = p_key), p_default)
$$;

CREATE OR REPLACE FUNCTION relationships_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'settings', jsonb_build_object(
      'enforce_gecol_contractor', public.relationships_setting('relationships.enforce_gecol_contractor', false),
      'cancel_notify', public.relationships_setting('relationships.cancel_notify', true),
      'lifecycle_sync', public.relationships_setting('relationships.lifecycle_sync', false),
      'lifecycle_sync_contractor', public.relationships_setting('relationships.lifecycle_sync_contractor', false),
      'lifecycle_sync_user', public.relationships_setting('relationships.lifecycle_sync_user', false),
      'lifecycle_sync_task', public.relationships_setting('relationships.lifecycle_sync_task', false),
      'reciprocal_proposals', public.relationships_setting('relationships.reciprocal_proposals', true)),
    'orphans', public.relationship_orphans_json(),
    'reciprocity', public.register_link_reciprocity_json(),
    'fk', jsonb_build_object(
      'site_weather_site_fk', coalesce((SELECT convalidated FROM pg_constraint WHERE conname = 'site_weather_site_fk'), false),
      'hlc_pr_links_site_fk', coalesce((SELECT convalidated FROM pg_constraint WHERE conname = 'hlc_pr_links_site_fk'), false)),
    'contractors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'is_active', p.is_active,
        'open_records', (SELECT count(*) FROM public.register_records r WHERE r.external_party_id = p.id
                          AND r.is_current AND r.state IN ('entry', 'in_review', 'in_approval')))
        ORDER BY p.name) FROM public.external_parties p), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_save_relationships_settings(p_values jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; v jsonb; before jsonb := '{}'::jsonb; after_j jsonb := '{}'::jsonb;
  allowed text[] := ARRAY['enforce_gecol_contractor','cancel_notify','lifecycle_sync',
    'lifecycle_sync_contractor','lifecycle_sync_user','lifecycle_sync_task','reciprocal_proposals'];
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' OR p_values = '{}'::jsonb THEN
    RAISE EXCEPTION 'send at least one setting' USING ERRCODE = 'check_violation'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p_values) LOOP
    IF NOT (k = ANY (allowed)) OR jsonb_typeof(v) <> 'boolean' THEN
      RAISE EXCEPTION 'unknown or non-boolean relationship setting %', k USING ERRCODE = 'check_violation'; END IF;
    before := before || jsonb_build_object(k, public.relationships_setting('relationships.' || k, k IN ('cancel_notify','reciprocal_proposals')));
    INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('relationships.' || k, v, 'Report2 relationships setting (9111).', public.app_actor(), now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
    after_j := after_j || jsonb_build_object(k, v);
  END LOOP;
  PERFORM public.log_audit_write('relationships_settings_update', 'setting', 'relationships', before, after_j, btrim(p_reason));
  RETURN jsonb_build_object('settings', after_j);
END $$;

-- Contractor deactivate/reactivate with notify + optional reassign of open work to a successor party.
CREATE OR REPLACE FUNCTION admin_set_contractor_active_v2(p_party uuid, p_active boolean, p_reason text,
  p_force boolean DEFAULT false, p_reassign_to uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur record; open_n integer; moved integer := 0; rcpts uuid[];
BEGIN
  PERFORM public.arc19_caller_check('admin_set_contractor_active_v2');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT id, name, is_active INTO cur FROM public.external_parties WHERE id = p_party FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'contractor not found' USING ERRCODE = 'no_data_found'; END IF;
  IF p_reassign_to IS NOT NULL AND (p_reassign_to = p_party OR NOT EXISTS
      (SELECT 1 FROM public.external_parties WHERE id = p_reassign_to AND is_active)) THEN
    RAISE EXCEPTION 'successor must be another active contractor' USING ERRCODE = 'check_violation'; END IF;
  SELECT count(*) INTO open_n FROM public.register_records
   WHERE external_party_id = p_party AND is_current AND state IN ('entry', 'in_review', 'in_approval');
  IF NOT p_active AND open_n > 0 AND NOT coalesce(p_force, false) AND p_reassign_to IS NULL THEN
    RAISE EXCEPTION 'contractor has % open record(s); reassign them or pass force', open_n
      USING ERRCODE = 'check_violation'; END IF;
  IF NOT p_active THEN
    SELECT array_agg(DISTINCT u) INTO rcpts FROM (
      SELECT unnest(ARRAY[r.created_by, r.ball_in_court_user_id]) AS u FROM public.register_records r
       WHERE r.external_party_id = p_party AND r.is_current AND r.state IN ('entry', 'in_review', 'in_approval')
      UNION
      SELECT x.created_by FROM public.register_records r
        JOIN public.register_links k ON k.is_active AND k.target_register = r.register_key
        JOIN public.register_records x ON x.register_key = k.register_key AND x.is_current AND x.state <> 'voided'
         AND x.data ->> k.field_code IN (r.id::text, r.entity_id::text)
       WHERE public.relationships_setting('relationships.lifecycle_sync_contractor', false)
         AND r.external_party_id = p_party AND r.is_current AND r.state IN ('entry', 'in_review', 'in_approval')
    ) s WHERE u IS NOT NULL;
    IF p_reassign_to IS NOT NULL THEN
      UPDATE public.register_records SET external_party_id = p_reassign_to
       WHERE external_party_id = p_party AND is_current AND state IN ('entry', 'in_review', 'in_approval');
      GET DIAGNOSTICS moved = ROW_COUNT;
    END IF;
  END IF;
  UPDATE public.external_parties SET is_active = p_active WHERE id = p_party;
  IF NOT p_active AND rcpts IS NOT NULL THEN
    PERFORM public.notify('contractor_deactivated', 'external_party', p_party, rcpts,
      'Contractor deactivated / تم إيقاف مقاول',
      cur.name || CASE WHEN moved > 0 THEN ' — open work reassigned / أُعيد إسناد العمل المفتوح' ELSE '' END, NULL);
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_active THEN 'contractor_reactivated' ELSE 'contractor_deactivated' END,
    'external_party', p_party::text, jsonb_build_object('is_active', cur.is_active),
    jsonb_build_object('is_active', p_active, 'open_records', open_n, 'reassigned', moved, 'reassign_to', p_reassign_to),
    btrim(p_reason));
  RETURN jsonb_build_object('id', p_party, 'is_active', p_active, 'open_records', open_n, 'reassigned', moved);
END $$;

-- User deactivation hook: ball (tasks + records) and pending approval votes move to the successor.
CREATE OR REPLACE FUNCTION admin_reassign_user_work_v2(p_from uuid, p_to uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nt integer; nr integer; nv integer;
BEGIN
  PERFORM public.arc19_caller_check('admin_reassign_user_work_v2');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_from = p_to OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_to AND deleted_at IS NULL
      AND status = 'active') THEN
    RAISE EXCEPTION 'successor must be another active user' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.task_instances SET ball_in_court_user_id = p_to
   WHERE ball_in_court_user_id = p_from AND state IN ('open', 'entry', 'in_review', 'in_approval');
  GET DIAGNOSTICS nt = ROW_COUNT;
  UPDATE public.register_records SET ball_in_court_user_id = p_to
   WHERE ball_in_court_user_id = p_from AND is_current AND state IN ('entry', 'in_review', 'in_approval');
  GET DIAGNOSTICS nr = ROW_COUNT;
  DELETE FROM public.task_level_voters v WHERE v.user_id = p_from AND v.voted_at IS NULL
    AND EXISTS (SELECT 1 FROM public.task_level_voters w WHERE w.task_id = v.task_id
                AND w.level = v.level AND w.round = v.round AND w.user_id = p_to);
  UPDATE public.task_level_voters SET user_id = p_to WHERE user_id = p_from AND voted_at IS NULL;
  GET DIAGNOSTICS nv = ROW_COUNT;
  IF public.relationships_setting('relationships.lifecycle_sync_user', false) AND (nt + nr + nv) > 0 THEN
    PERFORM public.notify('work_reassigned', 'user', p_to, ARRAY[p_to],
      'Work reassigned to you / أُعيد إسناد عمل إليك', btrim(p_reason), NULL);
  END IF;
  PERFORM public.log_audit_write('user_work_reassigned', 'user', p_from::text, NULL,
    jsonb_build_object('to', p_to, 'tasks', nt, 'records', nr, 'approval_votes', nv), btrim(p_reason));
  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'tasks', nt, 'records', nr, 'approval_votes', nv);
END $$;

-- FK validate door: validates each NOT VALID relationship FK whose orphan count is zero; reports the rest.
CREATE OR REPLACE FUNCTION admin_validate_relationship_fks(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE orph jsonb; validated text[] := ARRAY[]::text[]; blocked jsonb := '{}'::jsonb;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  orph := jsonb_build_object(
    'site_weather_bad_site', (SELECT count(*) FROM public.site_weather w WHERE NOT EXISTS
      (SELECT 1 FROM public.sites s WHERE s.id = w.site_id)),
    'gecol_bad_contractor', (SELECT count(*) FROM public.register_records r
      WHERE r.register_key = 'gecol' AND coalesce(r.data ->> 'contractor_party', '') <> ''
        AND NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id::text = r.data ->> 'contractor_party')));
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_weather_site_fk' AND NOT convalidated) THEN
    IF (orph ->> 'site_weather_bad_site')::int = 0 THEN
      ALTER TABLE public.site_weather VALIDATE CONSTRAINT site_weather_site_fk;
      validated := validated || ARRAY['site_weather_site_fk'];
    ELSE blocked := blocked || jsonb_build_object('site_weather_site_fk', (orph ->> 'site_weather_bad_site')::int); END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hlc_pr_links_site_fk' AND NOT convalidated) THEN
    IF EXISTS (SELECT 1 FROM public.hlc_pr_links l WHERE NOT EXISTS
        (SELECT 1 FROM public.sites s WHERE s.id = l.site_id AND s.region_id = l.region_id)) THEN
      blocked := blocked || jsonb_build_object('hlc_pr_links_site_fk',
        (SELECT count(*) FROM public.hlc_pr_links l WHERE NOT EXISTS
          (SELECT 1 FROM public.sites s WHERE s.id = l.site_id AND s.region_id = l.region_id)));
    ELSE
      ALTER TABLE public.hlc_pr_links VALIDATE CONSTRAINT hlc_pr_links_site_fk;
      validated := validated || ARRAY['hlc_pr_links_site_fk'];
    END IF;
  END IF;
  PERFORM public.log_audit_write('relationship_fks_validated', 'setting', 'relationships', NULL,
    jsonb_build_object('validated', to_jsonb(validated), 'blocked', blocked), btrim(p_reason));
  RETURN jsonb_build_object('validated', to_jsonb(validated), 'blocked', blocked, 'orphans', orph);
END $$;

-- Reciprocal value sync: proposal only, respecting immutability (never writes the target in place).
CREATE TABLE IF NOT EXISTS reciprocal_link_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_record uuid NOT NULL, target_record uuid NOT NULL, target_entity uuid NOT NULL,
  target_register text NOT NULL, target_field text NOT NULL,
  before_value text, after_value text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'dismissed')),
  new_record uuid, created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz, closed_by uuid REFERENCES users(id),
  UNIQUE (source_record, target_record, target_field, after_value)
);
CREATE INDEX IF NOT EXISTS reciprocal_link_proposals_open ON reciprocal_link_proposals (status, created_at DESC);
REVOKE ALL ON reciprocal_link_proposals FROM PUBLIC;
ALTER TABLE reciprocal_link_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE reciprocal_link_proposals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reciprocal_link_proposals_definer ON reciprocal_link_proposals;
CREATE POLICY reciprocal_link_proposals_definer ON reciprocal_link_proposals FOR ALL TO sham_definer USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION reciprocal_link_propose() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k record; tgt record; rcpts uuid[];
BEGIN
  PERFORM public.arc19_caller_check('reciprocal_link_propose');
  IF NEW.state = 'voided' OR NOT NEW.is_current
     OR NOT public.relationships_setting('relationships.reciprocal_proposals', true) THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links
            WHERE is_active AND direction = 'two_way' AND reciprocal_field IS NOT NULL
              AND register_key = NEW.register_key AND coalesce(NEW.data ->> field_code, '') <> '' LOOP
    SELECT * INTO tgt FROM public.register_records t
     WHERE t.register_key = k.target_register AND t.is_current AND t.state <> 'voided'
       AND (t.id::text = NEW.data ->> k.field_code OR t.entity_id::text = NEW.data ->> k.field_code)
     LIMIT 1;
    IF FOUND AND coalesce(tgt.data ->> k.reciprocal_field, '') NOT IN (NEW.id::text, NEW.entity_id::text) THEN
      INSERT INTO public.reciprocal_link_proposals (source_record, target_record, target_entity,
        target_register, target_field, before_value, after_value)
      VALUES (NEW.id, tgt.id, tgt.entity_id, tgt.register_key, k.reciprocal_field,
        tgt.data ->> k.reciprocal_field, NEW.entity_id::text)
      ON CONFLICT (source_record, target_record, target_field, after_value) DO NOTHING;
      IF FOUND THEN
        SELECT array_agg(DISTINCT u) INTO rcpts FROM unnest(ARRAY[tgt.created_by, tgt.ball_in_court_user_id]) u WHERE u IS NOT NULL;
        IF rcpts IS NOT NULL THEN
          PERFORM public.notify('link_proposal', 'register_record', tgt.id, rcpts,
            'Reciprocal link proposed / اقتُرح رابط متبادل', k.reciprocal_field, NULL);
        END IF;
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reciprocal_link_propose ON register_records;
CREATE TRIGGER reciprocal_link_propose AFTER INSERT OR UPDATE OF data, state, is_current ON register_records
  FOR EACH ROW EXECUTE FUNCTION reciprocal_link_propose();

CREATE OR REPLACE FUNCTION reciprocal_link_proposals_json(p_status text DEFAULT 'open') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'status', q.status,
        'target_register', q.target_register, 'target_record', q.target_record, 'target_version', q.version_no,
        'target_code', q.tcode, 'target_field', q.target_field, 'before', q.before_value, 'after', q.after_value,
        'created_at', q.created_at, 'closed_at', q.closed_at, 'new_record', q.new_record) ORDER BY q.created_at DESC, q.id)
    FROM (SELECT p.*, g.version AS version_no, g.data ->> 'code' AS tcode
            FROM public.reciprocal_link_proposals p JOIN public.register_records g ON g.id = p.target_record
           WHERE (p_status = 'all' OR p.status = coalesce(p_status, 'open'))
             AND (public.app_actor_is_admin('settings', 'edit')
                  OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a))
           ORDER BY p.created_at DESC LIMIT 200) q), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION reciprocal_link_proposal_close(p_id uuid, p_status text, p_new_record uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); p public.reciprocal_link_proposals%ROWTYPE; g public.register_records%ROWTYPE; n public.register_records%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('applied', 'dismissed') THEN
    RAISE EXCEPTION 'applied or dismissed' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO p FROM public.reciprocal_link_proposals x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'proposal not found' USING ERRCODE = 'no_data_found'; END IF;
  SELECT * INTO g FROM public.register_records x WHERE x.id = p.target_record;
  IF NOT (public.app_actor_is_admin('settings', 'edit')
          OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a)) THEN
    RAISE EXCEPTION 'proposal not found' USING ERRCODE = 'no_data_found'; END IF;
  IF p.status <> 'open' THEN RAISE EXCEPTION 'proposal already closed' USING ERRCODE = 'check_violation'; END IF;
  IF p_status = 'applied' THEN
    SELECT * INTO n FROM public.register_records x WHERE x.id = p_new_record;
    IF NOT FOUND OR n.entity_id <> p.target_entity OR n.supersedes_id IS DISTINCT FROM p.target_record
       OR n.state <> 'entry' OR n.created_by IS DISTINCT FROM a
       OR coalesce(n.data ->> p.target_field, '') <> p.after_value THEN
      RAISE EXCEPTION 'new version must be yours, in entry, from the target, carrying the proposed value'
        USING ERRCODE = 'check_violation'; END IF;
  END IF;
  UPDATE public.reciprocal_link_proposals SET status = p_status,
    new_record = CASE WHEN p_status = 'applied' THEN p_new_record END, closed_at = now(), closed_by = a WHERE id = p_id;
  PERFORM public.log_audit_write('reciprocal_link_proposal_' || p_status, 'reciprocal_link_proposal', p_id::text,
    jsonb_build_object('field', p.target_field, 'value', p.before_value),
    jsonb_build_object('field', p.target_field, 'value', p.after_value, 'new_record', p_new_record),
    'Reciprocal link proposal');
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

-- Open link proposals visible to the caller (menu badge): link-trigger + reciprocal proposals.
CREATE OR REPLACE FUNCTION link_proposals_open_count() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n integer;
BEGIN
  IF a IS NULL THEN RETURN 0; END IF;
  SELECT (SELECT count(*) FROM public.link_trigger_proposals p
            JOIN public.register_records g ON g.id = p.target_record
           WHERE p.status = 'open' AND (public.app_actor_is_admin('settings', 'edit')
             OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a)))
       + (SELECT count(*) FROM public.reciprocal_link_proposals p
            JOIN public.register_records g ON g.id = p.target_record
           WHERE p.status = 'open' AND (public.app_actor_is_admin('settings', 'edit')
             OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a)))
    INTO n;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['relationships_setting(text,boolean)', 'relationships_settings_json()',
    'admin_save_relationships_settings(jsonb,text)',
    'admin_set_contractor_active_v2(uuid,boolean,text,boolean,uuid)',
    'admin_reassign_user_work_v2(uuid,uuid,text)', 'admin_validate_relationship_fks(text)',
    'reciprocal_link_propose()', 'reciprocal_link_proposals_json(text)',
    'reciprocal_link_proposal_close(uuid,text,uuid)', 'link_proposals_open_count()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  -- The FK validate door above is a definer function: VALIDATE CONSTRAINT needs the table owner, so the two tables
-- it may validate are definer-owned too (the same pattern as the other tables a definer function alters).
ALTER TABLE public.site_weather OWNER TO sham_definer;
ALTER TABLE public.hlc_pr_links OWNER TO sham_definer;
ALTER TABLE reciprocal_link_proposals OWNER TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION relationships_settings_json(),
      admin_save_relationships_settings(jsonb, text),
      admin_set_contractor_active_v2(uuid, boolean, text, boolean, uuid),
      admin_reassign_user_work_v2(uuid, uuid, text), admin_validate_relationship_fks(text),
      reciprocal_link_proposals_json(text), reciprocal_link_proposal_close(uuid, text, uuid),
      link_proposals_open_count() TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.reciprocal_link_proposals TO sham_reset_owner;
  END IF;
END $$;

DO $$
DECLARE def text; marker text := '''local_credentials'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('reciprocal_link_proposals' IN def) = 0 THEN
    IF (length(def) - length(replace(def, marker, ''))) / length(marker) <> 1 THEN
      RAISE EXCEPTION 'data_reset_plan(): the local_credentials anchor must occur exactly once, found %', (length(def) - length(replace(def, marker, ''))) / length(marker);
    END IF;
    EXECUTE replace(def, marker, marker || ' ''reciprocal_link_proposals'',');
  END IF;
END $$;
