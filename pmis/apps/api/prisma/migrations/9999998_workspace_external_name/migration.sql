-- 9999998_workspace_external_name (PR5 #4525, item 330; audit 2026-12-28).
-- Mirror: db/sql/9999998_workspace_external_name.sql (byte-identical).
-- Every visible/output name leaves the internal code identifier behind:
-- the ui.product_name default, the delay party value, register field
-- labels, the Connect bundle id default inside database doors, and any
-- stored function body still carrying the old visible name. A custom
-- product name an admin set is kept exactly as it is; only rows still
-- carrying the old default move. No row is deleted.

SELECT set_config('app.region_ids', '*', true);

-- 1. Product-name default: setting, registry default, read door.
DROP TRIGGER IF EXISTS b_settings_ui_product_name ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_product_name_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_product_name_delete ON settings;

UPDATE settings SET value = '{"name": "Workspace"}'::jsonb, updated_at = now()
 WHERE key = 'ui.product_name' AND value ->> 'name' IN ('Sham EPM', 'Sham PMIS');

CREATE TRIGGER b_settings_ui_product_name BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_product_name_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name' OR NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_product_name_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION ui_product_name_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; n text; d constant text := 'Workspace';
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.product_name';
  n := btrim(coalesce(v ->> 'name', ''));
  IF n = '' THEN n := d; END IF;
  RETURN jsonb_build_object('name', n, 'is_default', n = d, 'version', public.settings_etag('ui.product_name'));
END $$;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
    SET default_value = '{"name": "Workspace"}'::jsonb, updated_at = now()
    WHERE key = 'ui.product_name'
      AND default_value ->> 'name' IN ('Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace');
  END IF;
END $$;

-- 2. Delay party value 'sham' -> 'workspace': data, constraint, door.
DO $$
BEGIN
  IF to_regclass('public.task_delay_periods') IS NOT NULL THEN
    ALTER TABLE public.task_delay_periods DROP CONSTRAINT IF EXISTS task_delay_periods_party_check;
    BEGIN
      ALTER TABLE public.task_delay_periods DISABLE TRIGGER task_delay_periods_frozen;
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
    UPDATE public.task_delay_periods SET party = 'workspace' WHERE party = 'sham';
    BEGIN
      ALTER TABLE public.task_delay_periods ENABLE TRIGGER task_delay_periods_frozen;
    EXCEPTION WHEN undefined_object THEN NULL;
    END;
    ALTER TABLE public.task_delay_periods ADD CONSTRAINT task_delay_periods_party_check
      CHECK (party IN ('gecol', 'hlc', 'client', 'contractor', 'external', 'workspace'));
  END IF;
END $$;

-- 3. Register field labels that carried the identifier visibly.
DO $$
BEGIN
  IF to_regclass('public.register_fields') IS NOT NULL THEN
    UPDATE public.register_fields SET label_en = 'Issue Owner (Workspace)'
     WHERE register_key = 'issues' AND code = 'owner_user' AND label_en = 'Issue Owner (Sham)';
    UPDATE public.register_fields SET label_en = 'Team Owner / Lead (Workspace)'
     WHERE register_key = 'contractors' AND code = 'team_lead_user' AND label_en = 'Team Owner / Lead (Sham)';
    UPDATE public.register_fields SET label_ar = 'مسؤول الفريق (المنصة)'
     WHERE register_key = 'contractors' AND code = 'team_lead_user' AND label_ar = 'مسؤول الفريق (شام)';
  END IF;
END $$;

-- 4. Stored function bodies: old visible name, bundle id default and the
--    delay party literal move to the neutral name, door by door, from the
--    live definitions (never a guessed recreation).
DO $$
DECLARE f record; def text; patched text; n int := 0;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.prokind = 'f'
       AND (p.prosrc LIKE '%Sham EPM%' OR p.prosrc LIKE '%app.sham.connect%'
            OR p.prosrc LIKE '%a Sham person%')
  LOOP
    def := pg_get_functiondef(f.sig);
    patched := replace(replace(replace(def,
      'Sham EPM', 'Workspace'),
      'app.sham.connect', 'app.workspace.connect'),
      'a Sham person', 'a Workspace person');
    IF patched <> def THEN
      EXECUTE patched;
      n := n + 1;
    END IF;
  END LOOP;
  RAISE NOTICE 'workspace external name: % function bodies patched', n;
END $$;

DO $$
DECLARE def text; patched text;
BEGIN
  IF to_regprocedure('public.delay_period_propose(uuid,date,date,text,uuid,text,text)') IS NOT NULL THEN
    def := pg_get_functiondef('public.delay_period_propose(uuid,date,date,text,uuid,text,text)'::regprocedure);
    patched := replace(replace(def,
      '''gecol'', ''hlc'', ''client'', ''contractor'', ''external'', ''sham''',
      '''gecol'', ''hlc'', ''client'', ''contractor'', ''external'', ''workspace'''),
      'external or sham.', 'external or workspace.');
    IF patched <> def THEN EXECUTE patched; END IF;
  END IF;
END $$;

-- 5. Self-check: no visible default and no delay row carries the old name.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM settings
   WHERE key = 'ui.product_name' AND value ->> 'name' IN ('Sham EPM', 'Sham PMIS');
  IF n > 0 THEN RAISE EXCEPTION '9999998: ui.product_name still carries the old default'; END IF;
  IF to_regclass('public.task_delay_periods') IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.task_delay_periods WHERE party = 'sham';
    IF n > 0 THEN RAISE EXCEPTION '9999998: % delay periods still carry the old party value', n; END IF;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_identity_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9999998, 'setting', 'ui.product_name', 'default', 'Workspace',
                           'delay_party', 'workspace', 'bundle_id', 'app.workspace.connect'),
        'External name closure (migration 9999998): visible surfaces carry Workspace; the internal code identifier stays in code only. A custom product name is kept.');
