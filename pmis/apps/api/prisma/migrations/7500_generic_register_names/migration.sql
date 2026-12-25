-- 7500_generic_register_names: the registers GECOL and HLC become generic: grid_power and optical_fiber.
-- Renames every table, column, index, constraint, trigger and function that carried the old names, rewrites the function, trigger,
-- check and index definitions, and updates every stored code (register keys, template ids, role codes, permission modules, settings,
-- layouts) in every table except the audit trail, which keeps its old values (the readers of the audit log accept both).
-- Old migrations and their mirrors are never edited. gh_map below is the same ordered rule list the repository rename used.
-- The migration ends with a self-check that fails (and rolls everything back) if an old name is still in the catalogue or in the data.
-- Mirror: db/sql/7500_generic_register_names.sql (byte identical).

CREATE FUNCTION pg_temp.gh_map(s text, code boolean DEFAULT false) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE v text := s;
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF v !~* '(gecol|hlc|جيكول)' THEN RETURN v; END IF;
  IF v ~ '[؀-ۿ]' THEN
    IF code THEN
        v := regexp_replace(v, 'الشركة العامة للكهرباء \(GECOL\)', 'شركة الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'شركة هاتف ليبيا \(HLC\)', 'شركة الألياف الضوئية', 'g');
        v := regexp_replace(v, 'scope_gecol_power', 'scope_grid_power', 'g');
        v := regexp_replace(v, 'scope_hlc_fiber', 'scope_optical_fiber', 'g');
        v := regexp_replace(v, 'gecol_power', 'grid_power', 'g');
        v := regexp_replace(v, 'hlc_fiber', 'optical_fiber', 'g');
        v := regexp_replace(v, 'GECOL power', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'HLC fiber', 'الألياف الضوئية', 'g');
        v := regexp_replace(v, 'GECOL ?/ ?HLC', 'الشبكة الكهربائية / الألياف الضوئية', 'g');
        v := regexp_replace(v, 'TPL-GECOL', 'TPL-GRID-POWER', 'g');
        v := regexp_replace(v, 'TPL-HLC', 'TPL-OPTICAL-FIBER', 'g');
        v := regexp_replace(v, 'RG-GECOL', 'RG-GRID-POWER', 'g');
        v := regexp_replace(v, 'RG-HLC', 'RG-OPTICAL-FIBER', 'g');
        v := regexp_replace(v, '(?<=_)GECOL|GECOL(?=_)', 'GRID_POWER', 'g');
        v := regexp_replace(v, '(?<=_)HLC|HLC(?=_)', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, '(?<=-)GECOL|GECOL(?=-)', 'GRID-POWER', 'g');
        v := regexp_replace(v, '(?<=-)HLC|HLC(?=-)', 'OPTICAL-FIBER', 'g');
        v := regexp_replace(v, '^GECOL$|(?<=[\''"])GECOL(?=[\''"])', 'GRID_POWER', 'g');
        v := regexp_replace(v, '^HLC$|(?<=[\''"])HLC(?=[\''"])', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])GECOL(?![A-Za-z0-9])', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])HLC(?![A-Za-z0-9])', 'الألياف الضوئية', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])Gecol(?![A-Za-z0-9])', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])Hlc(?![A-Za-z0-9])', 'الألياف الضوئية', 'g');
        v := regexp_replace(v, 'GECOL', 'GRID_POWER', 'g');
        v := regexp_replace(v, 'HLC', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, 'الجيكول', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'جيكول', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'Gecol', 'GridPower', 'g');
        v := regexp_replace(v, 'Hlc', 'OpticalFiber', 'g');
        v := regexp_replace(v, 'gecol(?=[A-Z])', 'gridPower', 'g');
        v := regexp_replace(v, 'hlc(?=[A-Z])', 'opticalFiber', 'g');
        v := regexp_replace(v, '(?<=-)gecol(?![_])|(?<![_])gecol(?=-)', 'grid-power', 'g');
        v := regexp_replace(v, '(?<=-)hlc(?![_])|(?<![_])hlc(?=-)', 'optical-fiber', 'g');
        v := regexp_replace(v, 'gecol', 'grid_power', 'g');
        v := regexp_replace(v, 'hlc', 'optical_fiber', 'g');
    ELSE
        v := regexp_replace(v, 'الشركة العامة للكهرباء \(GECOL\)', 'شركة الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'شركة هاتف ليبيا \(HLC\)', 'شركة الألياف الضوئية', 'g');
        v := regexp_replace(v, 'scope_gecol_power', 'scope_grid_power', 'g');
        v := regexp_replace(v, 'scope_hlc_fiber', 'scope_optical_fiber', 'g');
        v := regexp_replace(v, 'gecol_power', 'grid_power', 'g');
        v := regexp_replace(v, 'hlc_fiber', 'optical_fiber', 'g');
        v := regexp_replace(v, 'GECOL power', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'HLC fiber', 'الألياف الضوئية', 'g');
        v := regexp_replace(v, 'GECOL ?/ ?HLC', 'الشبكة الكهربائية / الألياف الضوئية', 'g');
        v := regexp_replace(v, 'TPL-GECOL', 'TPL-GRID-POWER', 'g');
        v := regexp_replace(v, 'TPL-HLC', 'TPL-OPTICAL-FIBER', 'g');
        v := regexp_replace(v, 'RG-GECOL', 'RG-GRID-POWER', 'g');
        v := regexp_replace(v, 'RG-HLC', 'RG-OPTICAL-FIBER', 'g');
        v := regexp_replace(v, '(?<=_)GECOL|GECOL(?=_)', 'GRID_POWER', 'g');
        v := regexp_replace(v, '(?<=_)HLC|HLC(?=_)', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, '(?<=-)GECOL|GECOL(?=-)', 'GRID-POWER', 'g');
        v := regexp_replace(v, '(?<=-)HLC|HLC(?=-)', 'OPTICAL-FIBER', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])GECOL(?![A-Za-z0-9])', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])HLC(?![A-Za-z0-9])', 'الألياف الضوئية', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])Gecol(?![A-Za-z0-9])', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])Hlc(?![A-Za-z0-9])', 'الألياف الضوئية', 'g');
        v := regexp_replace(v, 'GECOL', 'GRID_POWER', 'g');
        v := regexp_replace(v, 'HLC', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, 'الجيكول', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'جيكول', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'Gecol', 'GridPower', 'g');
        v := regexp_replace(v, 'Hlc', 'OpticalFiber', 'g');
        v := regexp_replace(v, 'gecol(?=[A-Z])', 'gridPower', 'g');
        v := regexp_replace(v, 'hlc(?=[A-Z])', 'opticalFiber', 'g');
        v := regexp_replace(v, '(?<=-)gecol(?![_])|(?<![_])gecol(?=-)', 'grid-power', 'g');
        v := regexp_replace(v, '(?<=-)hlc(?![_])|(?<![_])hlc(?=-)', 'optical-fiber', 'g');
        v := regexp_replace(v, 'gecol', 'grid_power', 'g');
        v := regexp_replace(v, 'hlc', 'optical_fiber', 'g');
    END IF;
  ELSE
    IF code THEN
        v := regexp_replace(v, 'الشركة العامة للكهرباء \(GECOL\)', 'شركة الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'شركة هاتف ليبيا \(HLC\)', 'شركة الألياف الضوئية', 'g');
        v := regexp_replace(v, 'scope_gecol_power', 'scope_grid_power', 'g');
        v := regexp_replace(v, 'scope_hlc_fiber', 'scope_optical_fiber', 'g');
        v := regexp_replace(v, 'gecol_power', 'grid_power', 'g');
        v := regexp_replace(v, 'hlc_fiber', 'optical_fiber', 'g');
        v := regexp_replace(v, 'GECOL Power(?![-A-Za-z0-9])', 'Grid power', 'g');
        v := regexp_replace(v, 'HLC Fiber', 'Optical fiber', 'g');
        v := regexp_replace(v, 'GECOL power', 'Grid power', 'g');
        v := regexp_replace(v, 'HLC fiber', 'Optical fiber', 'g');
        v := regexp_replace(v, 'GECOL ?/ ?HLC', 'Grid power / Optical fiber', 'g');
        v := regexp_replace(v, 'TPL-GECOL', 'TPL-GRID-POWER', 'g');
        v := regexp_replace(v, 'TPL-HLC', 'TPL-OPTICAL-FIBER', 'g');
        v := regexp_replace(v, 'RG-GECOL', 'RG-GRID-POWER', 'g');
        v := regexp_replace(v, 'RG-HLC', 'RG-OPTICAL-FIBER', 'g');
        v := regexp_replace(v, '(?<=_)GECOL|GECOL(?=_)', 'GRID_POWER', 'g');
        v := regexp_replace(v, '(?<=_)HLC|HLC(?=_)', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, '(?<=[:.])GECOL(?![A-Za-z0-9])', 'GRID_POWER', 'g');
        v := regexp_replace(v, '(?<=[:.])HLC(?![A-Za-z0-9])', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, '(?<=-)GECOL|GECOL(?=-)', 'GRID-POWER', 'g');
        v := regexp_replace(v, '(?<=-)HLC|HLC(?=-)', 'OPTICAL-FIBER', 'g');
        v := regexp_replace(v, '^GECOL$|(?<=[\''"])GECOL(?=[\''"])', 'GRID_POWER', 'g');
        v := regexp_replace(v, '^HLC$|(?<=[\''"])HLC(?=[\''"])', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])GECOL(?![A-Za-z0-9])', 'Grid power', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])HLC(?![A-Za-z0-9])', 'Optical fiber', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])Gecol(?![A-Za-z0-9])', 'Grid power', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])Hlc(?![A-Za-z0-9])', 'Optical fiber', 'g');
        v := regexp_replace(v, 'GECOL', 'GRID_POWER', 'g');
        v := regexp_replace(v, 'HLC', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, 'الجيكول', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'جيكول', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'Gecol', 'GridPower', 'g');
        v := regexp_replace(v, 'Hlc', 'OpticalFiber', 'g');
        v := regexp_replace(v, 'gecol(?=[A-Z])', 'gridPower', 'g');
        v := regexp_replace(v, 'hlc(?=[A-Z])', 'opticalFiber', 'g');
        v := regexp_replace(v, '(?<=-)gecol(?![_])|(?<![_])gecol(?=-)', 'grid-power', 'g');
        v := regexp_replace(v, '(?<=-)hlc(?![_])|(?<![_])hlc(?=-)', 'optical-fiber', 'g');
        v := regexp_replace(v, 'gecol', 'grid_power', 'g');
        v := regexp_replace(v, 'hlc', 'optical_fiber', 'g');
    ELSE
        v := regexp_replace(v, 'الشركة العامة للكهرباء \(GECOL\)', 'شركة الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'شركة هاتف ليبيا \(HLC\)', 'شركة الألياف الضوئية', 'g');
        v := regexp_replace(v, 'scope_gecol_power', 'scope_grid_power', 'g');
        v := regexp_replace(v, 'scope_hlc_fiber', 'scope_optical_fiber', 'g');
        v := regexp_replace(v, 'gecol_power', 'grid_power', 'g');
        v := regexp_replace(v, 'hlc_fiber', 'optical_fiber', 'g');
        v := regexp_replace(v, 'GECOL Power(?![-A-Za-z0-9])', 'Grid power', 'g');
        v := regexp_replace(v, 'HLC Fiber', 'Optical fiber', 'g');
        v := regexp_replace(v, 'GECOL power', 'Grid power', 'g');
        v := regexp_replace(v, 'HLC fiber', 'Optical fiber', 'g');
        v := regexp_replace(v, 'GECOL ?/ ?HLC', 'Grid power / Optical fiber', 'g');
        v := regexp_replace(v, 'TPL-GECOL', 'TPL-GRID-POWER', 'g');
        v := regexp_replace(v, 'TPL-HLC', 'TPL-OPTICAL-FIBER', 'g');
        v := regexp_replace(v, 'RG-GECOL', 'RG-GRID-POWER', 'g');
        v := regexp_replace(v, 'RG-HLC', 'RG-OPTICAL-FIBER', 'g');
        v := regexp_replace(v, '(?<=_)GECOL|GECOL(?=_)', 'GRID_POWER', 'g');
        v := regexp_replace(v, '(?<=_)HLC|HLC(?=_)', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, '(?<=-)GECOL|GECOL(?=-)', 'GRID-POWER', 'g');
        v := regexp_replace(v, '(?<=-)HLC|HLC(?=-)', 'OPTICAL-FIBER', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])GECOL(?![A-Za-z0-9])', 'Grid power', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])HLC(?![A-Za-z0-9])', 'Optical fiber', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])Gecol(?![A-Za-z0-9])', 'Grid power', 'g');
        v := regexp_replace(v, '(?<![A-Za-z0-9])Hlc(?![A-Za-z0-9])', 'Optical fiber', 'g');
        v := regexp_replace(v, 'GECOL', 'GRID_POWER', 'g');
        v := regexp_replace(v, 'HLC', 'OPTICAL_FIBER', 'g');
        v := regexp_replace(v, 'الجيكول', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'جيكول', 'الشبكة الكهربائية', 'g');
        v := regexp_replace(v, 'Gecol', 'GridPower', 'g');
        v := regexp_replace(v, 'Hlc', 'OpticalFiber', 'g');
        v := regexp_replace(v, 'gecol(?=[A-Z])', 'gridPower', 'g');
        v := regexp_replace(v, 'hlc(?=[A-Z])', 'opticalFiber', 'g');
        v := regexp_replace(v, '(?<=-)gecol(?![_])|(?<![_])gecol(?=-)', 'grid-power', 'g');
        v := regexp_replace(v, '(?<=-)hlc(?![_])|(?<![_])hlc(?=-)', 'optical-fiber', 'g');
        v := regexp_replace(v, 'gecol', 'grid_power', 'g');
        v := regexp_replace(v, 'hlc', 'optical_fiber', 'g');
    END IF;
  END IF;
  RETURN v;
END $f$;

-- The schema-declared renames run explicitly first (the catalogue sweep below
-- then finds nothing left for them); literal statements keep the static
-- schema-drift replay able to see every column and enum value the schema
-- declares.
ALTER TABLE public.sites RENAME COLUMN scope_gecol_power TO scope_grid_power;
ALTER TABLE public.sites RENAME COLUMN scope_hlc_fiber TO scope_optical_fiber;
ALTER TYPE "FieldEntityType" RENAME VALUE 'gecol' TO 'grid_power';
ALTER TYPE "FieldEntityType" RENAME VALUE 'hlc' TO 'optical_fiber';
ALTER TYPE "ExternalPartyType" RENAME VALUE 'gecol' TO 'grid_power';
ALTER TYPE "ExternalPartyType" RENAME VALUE 'hlc' TO 'optical_fiber';

DO $mig$
DECLARE
  pat CONSTANT text := '(gecol|hlc|جيكول)';
  r record;
  nn text;
  skip_tables CONSTANT text[] := ARRAY['audit_log', 'audit_field_changes'];
  fks jsonb := '[]'::jsonb;
  trg jsonb := '[]'::jsonb;
  chk jsonb := '[]'::jsonb;
  idx jsonb := '[]'::jsonb;
  tbls text[] := '{}';
  n bigint;
  f jsonb;
BEGIN
  -- 1. enum values
  FOR r IN SELECT t.typname, e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid JOIN pg_namespace ns ON ns.oid = t.typnamespace
           WHERE ns.nspname = 'public' AND e.enumlabel ~* pat LOOP
    EXECUTE format('ALTER TYPE public.%I RENAME VALUE %L TO %L', r.typname, r.enumlabel, pg_temp.gh_map(r.enumlabel));
  END LOOP;

  -- 2a. tables
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname ~* pat ORDER BY 1 LOOP
    EXECUTE format('ALTER TABLE public.%I RENAME TO %I', r.relname, pg_temp.gh_map(r.relname));
  END LOOP;
  -- 2b. columns
  FOR r IN SELECT c.relname, a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped AND a.attname ~* pat ORDER BY 1, 2 LOOP
    EXECUTE format('ALTER TABLE public.%I RENAME COLUMN %I TO %I', r.relname, r.attname, pg_temp.gh_map(r.attname));
  END LOOP;
  -- 2c. constraints, then indexes that no constraint owns
  FOR r IN SELECT c.relname, k.conname FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND k.conname ~* pat ORDER BY 1, 2 LOOP
    EXECUTE format('ALTER TABLE public.%I RENAME CONSTRAINT %I TO %I', r.relname, r.conname, pg_temp.gh_map(r.conname));
  END LOOP;
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND c.relkind = 'i' AND c.relname ~* pat ORDER BY 1 LOOP
    EXECUTE format('ALTER INDEX public.%I RENAME TO %I', r.relname, pg_temp.gh_map(r.relname));
  END LOOP;
  -- 2d. triggers
  FOR r IN SELECT c.relname, g.tgname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND NOT g.tgisinternal AND g.tgname ~* pat ORDER BY 1, 2 LOOP
    EXECUTE format('ALTER TRIGGER %I ON public.%I RENAME TO %I', r.tgname, r.relname, pg_temp.gh_map(r.tgname));
  END LOOP;
  -- 2e. functions and procedures (the name only; the signature stays)
  FOR r IN SELECT p.oid::regprocedure::text AS sig, p.proname FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
           WHERE ns.nspname = 'public' AND p.prokind IN ('f', 'p') AND p.proname ~* pat ORDER BY 1 LOOP
    EXECUTE format('ALTER ROUTINE %s RENAME TO %I', r.sig, pg_temp.gh_map(r.proname));
  END LOOP;

  -- 3a. function and procedure bodies, signatures and defaults
  FOR r IN SELECT p.oid, p.oid::regprocedure::text AS sig, p.proacl, pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
           WHERE ns.nspname = 'public' AND p.prokind IN ('f', 'p') AND pg_get_functiondef(p.oid) ~* pat ORDER BY p.oid LOOP
    BEGIN
      EXECUTE pg_temp.gh_map(r.def, true);
    EXCEPTION WHEN invalid_function_definition THEN
      -- the names of OUT columns changed: drop the function, create it again and give back the same privileges
      EXECUTE 'DROP ROUTINE ' || r.sig;
      EXECUTE pg_temp.gh_map(r.def, true);
      IF r.proacl IS NOT NULL THEN
        nn := pg_temp.gh_map(r.sig);
        EXECUTE 'REVOKE ALL ON ROUTINE ' || nn || ' FROM PUBLIC';
        FOR f IN SELECT jsonb_build_object('g', CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END) AS j
                 FROM aclexplode(r.proacl) a LOOP
          EXECUTE 'GRANT EXECUTE ON ROUTINE ' || nn || ' TO ' || (f->>'g');
        END LOOP;
      END IF;
    END;
  END LOOP;
  -- 3b. column defaults
  FOR r IN SELECT c.relname, a.attname, pg_get_expr(d.adbin, d.adrelid) AS expr FROM pg_attrdef d JOIN pg_class c ON c.oid = d.adrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
           JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
           WHERE ns.nspname = 'public' AND pg_get_expr(d.adbin, d.adrelid) ~* pat LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I SET DEFAULT %s', r.relname, r.attname, pg_temp.gh_map(r.expr, true));
  END LOOP;
  -- 3c. views
  FOR r IN SELECT c.relname, pg_get_viewdef(c.oid) AS def FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND c.relkind = 'v' AND pg_get_viewdef(c.oid) ~* pat LOOP
    EXECUTE format('CREATE OR REPLACE VIEW public.%I AS %s', r.relname, pg_temp.gh_map(r.def, true));
  END LOOP;
  -- 3d. triggers whose definition still names an old value (WHEN conditions, arguments)
  FOR r IN SELECT g.oid, c.relname, g.tgname, pg_get_triggerdef(g.oid) AS def FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND NOT g.tgisinternal AND pg_get_triggerdef(g.oid) ~* pat LOOP
    EXECUTE format('DROP TRIGGER %I ON public.%I', r.tgname, r.relname);
    EXECUTE pg_temp.gh_map(r.def, true);
  END LOOP;
  -- 3e. indexes whose definition still names an old value (partial and expression indexes)
  FOR r IN SELECT i.indexname, i.indexdef FROM pg_indexes i
           WHERE i.schemaname = 'public' AND i.indexdef ~* pat
             AND NOT EXISTS (SELECT 1 FROM pg_constraint k JOIN pg_class ic ON ic.oid = k.conindid WHERE ic.relname = i.indexname) LOOP
    EXECUTE format('DROP INDEX public.%I', r.indexname);
    EXECUTE pg_temp.gh_map(r.indexdef);
  END LOOP;
  -- 3f. check constraints whose definition still names an old value: dropped now, added back after the data moved
  FOR r IN SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
           WHERE ns.nspname = 'public' AND k.contype = 'c' AND pg_get_constraintdef(k.oid) ~* pat LOOP
    chk := chk || jsonb_build_object('t', r.relname, 'n', r.conname, 'd', pg_temp.gh_map(r.def, true));
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.relname, r.conname);
  END LOOP;

  -- 4. data. Foreign keys that touch a column with old values are dropped and added back, user triggers on those tables are paused, and
  -- the audit trail is left alone.
  CREATE TEMP TABLE gh_cols ON COMMIT DROP AS
  SELECT c.relname AS t, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS typ, a.attnum, c.oid AS reloid
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
  WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped AND c.relname <> ALL (skip_tables)
    AND a.atttypid IN ('text'::regtype, 'varchar'::regtype, 'jsonb'::regtype, 'json'::regtype, 'text[]'::regtype, 'varchar[]'::regtype);
  DELETE FROM gh_cols g WHERE NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = g.reloid AND c.relispartition) AND false;
  FOR r IN SELECT * FROM gh_cols ORDER BY t, attnum LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %I::text ~* %L', r.t, r.col, pat) INTO n;
    IF n = 0 THEN DELETE FROM gh_cols WHERE t = r.t AND col = r.col; END IF;
  END LOOP;
  SELECT array_agg(DISTINCT t) INTO tbls FROM gh_cols;
  tbls := COALESCE(tbls, '{}');
  FOR r IN SELECT k.conname, c.relname, pg_get_constraintdef(k.oid) AS def
           FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
           WHERE k.contype = 'f' AND c.relnamespace = 'public'::regnamespace
             AND (EXISTS (SELECT 1 FROM gh_cols g WHERE g.reloid = k.conrelid AND g.attnum = ANY (k.conkey))
               OR EXISTS (SELECT 1 FROM gh_cols g WHERE g.reloid = k.confrelid AND g.attnum = ANY (k.confkey))) LOOP
    fks := fks || jsonb_build_object('t', r.relname, 'n', r.conname, 'd', r.def);
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.relname, r.conname);
  END LOOP;
  FOR r IN SELECT c.relname, g.tgname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
           WHERE NOT g.tgisinternal AND g.tgenabled = 'O' AND c.relname = ANY (tbls) AND c.relnamespace = 'public'::regnamespace LOOP
    trg := trg || jsonb_build_object('t', r.relname, 'n', r.tgname);
    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER %I', r.relname, r.tgname);
  END LOOP;
  FOR r IN SELECT *, (col !~* '(label|name|desc|header|note|reason|title|text|body|message)') AS iscode FROM gh_cols ORDER BY t, attnum LOOP
    IF r.t = 'external_party_type_map' AND r.col = 'source' THEN
      -- the keys of this map are the normalised spelling (lower case, no spaces or punctuation): check constraint source = p4b_norm(source)
      EXECUTE format('UPDATE public.%I SET %I = public.p4b_norm(pg_temp.gh_map(%I, true)) WHERE %I ~* %L', r.t, r.col, r.col, r.col, pat);
    ELSIF r.typ IN ('text', 'character varying') THEN
      EXECUTE format('UPDATE public.%I SET %I = pg_temp.gh_map(%I, %L) WHERE %I ~* %L', r.t, r.col, r.col, r.iscode, r.col, pat);
    ELSIF r.typ IN ('jsonb', 'json') THEN
      EXECUTE format('UPDATE public.%I SET %I = pg_temp.gh_map(%I::text, true)::%s WHERE %I::text ~* %L', r.t, r.col, r.col, r.typ, r.col, pat);
    ELSE
      EXECUTE format('UPDATE public.%I SET %I = (SELECT array_agg(pg_temp.gh_map(x, true) ORDER BY o) FROM unnest(%I) WITH ORDINALITY u(x, o)) WHERE %I::text ~* %L', r.t, r.col, r.col, r.col, pat);
    END IF;
  END LOOP;
  -- the header texts of the issued template versions changed with the names: their stored checksum follows (the file upload recomputes it from the header row)
  UPDATE public.template_versions v SET columns = (SELECT jsonb_agg(jsonb_set(x, '{header_checksum}', to_jsonb(public.tpl_header_checksum(x -> 'columns'))) ORDER BY o) FROM jsonb_array_elements(v.columns) WITH ORDINALITY u(x, o))
    FROM public.template_definitions d WHERE d.id = v.template_def_id AND d.kind = 'master' AND jsonb_typeof(v.columns) = 'array' AND jsonb_array_length(v.columns) > 0;
  UPDATE public.template_versions v SET header_checksum = public.tpl_master_checksum(v.columns), field_set_hash = public.tpl_master_hash(v.columns)
    FROM public.template_definitions d WHERE d.id = v.template_def_id AND d.kind = 'master' AND jsonb_typeof(v.columns) = 'array' AND jsonb_array_length(v.columns) > 0;
  UPDATE public.template_versions v SET header_checksum = public.tpl_header_checksum(v.columns)
    FROM public.template_definitions d WHERE d.id = v.template_def_id AND d.kind <> 'master' AND v.header_checksum IS DISTINCT FROM public.tpl_header_checksum(v.columns) AND jsonb_typeof(v.columns) = 'array' AND jsonb_array_length(v.columns) > 0;

  FOR f IN SELECT * FROM jsonb_array_elements(trg) LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER %I', f->>'t', f->>'n');
  END LOOP;
  FOR f IN SELECT * FROM jsonb_array_elements(fks) LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', f->>'t', f->>'n', f->>'d');
  END LOOP;
  FOR f IN SELECT * FROM jsonb_array_elements(chk) LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', f->>'t', f->>'n', f->>'d');
  END LOOP;

  -- 5. self-check: nothing with an old name is left in the catalogue, and nothing in the data outside the audit trail
  FOR r IN
    SELECT 'table ' || c.relname AS what FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname ~* pat
    UNION ALL SELECT 'column ' || c.relname || '.' || a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v') AND a.attnum > 0 AND NOT a.attisdropped AND a.attname ~* pat
    UNION ALL SELECT 'function ' || p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND (p.proname ~* pat OR pg_get_functiondef(p.oid) ~* pat)
    UNION ALL SELECT 'trigger ' || g.tgname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE c.relnamespace = 'public'::regnamespace AND NOT g.tgisinternal AND pg_get_triggerdef(g.oid) ~* pat
    UNION ALL SELECT 'constraint ' || k.conname FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid WHERE c.relnamespace = 'public'::regnamespace AND (k.conname ~* pat OR pg_get_constraintdef(k.oid) ~* pat)
    UNION ALL SELECT 'index ' || i.indexname FROM pg_indexes i WHERE i.schemaname = 'public' AND (i.indexname ~* pat OR i.indexdef ~* pat)
    UNION ALL SELECT 'view ' || v.viewname FROM pg_views v WHERE v.schemaname = 'public' AND (v.viewname ~* pat OR v.definition ~* pat)
    UNION ALL SELECT 'enum ' || e.enumlabel FROM pg_enum e WHERE e.enumlabel ~* pat
  LOOP
    RAISE EXCEPTION 'generic names: an old name is left: %', r.what;
  END LOOP;
  FOR r IN SELECT * FROM gh_cols ORDER BY t, attnum LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %I::text ~* %L', r.t, r.col, pat) INTO n;
    IF n > 0 THEN RAISE EXCEPTION 'generic names: % rows of %.% still hold an old name', n, r.t, r.col; END IF;
  END LOOP;
END
$mig$;
