-- 999993_grid_power_optical_fiber_forward_fix (contract 0.15.999993): forward fix for the 7500 generic
-- register names (grid_power / optical_fiber) against the seeds that sort AFTER 7500 in lexicographic
-- migration order and therefore re-introduced the old register keys on a fresh install:
--   8022  the auto-fill rule for the optical fiber team (and its team_id field, whose insert was
--         guarded by the old register definition and so never landed after the rename);
--   9639  the settings-registry catalogue rows (derive.rules, expiry.radar, the order-warnings key
--         and registers.ready_notify defaults);
--   9642  the order-warnings owner door in the same catalogue;
--   9653  the gate-lock description wording;
--   9998  the definer-door patch list, which named the pre-rename function and so skipped the
--         renamed optical_fiber_c3_close.
-- Seeds sorting before 7500 (10870, 11722, 12311) are already rewritten by 7500 itself and are not
-- touched here. No merged migration is edited. Every statement is guarded and idempotent: a table,
-- row or function that is absent is skipped, and a value an administrator already changed to the new
-- names is left untouched. The audit trail keeps its old values.
-- Mirror: db/sql/999993_grid_power_optical_fiber_forward_fix.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $fix$
BEGIN
  -- 8022: the team field on the optical fiber register (insert was skipped after the rename).
  IF to_regclass('public.register_fields') IS NOT NULL
     AND to_regclass('public.register_definitions') IS NOT NULL THEN
    DELETE FROM register_fields f
     WHERE f.register_key = 'hlc' AND f.code = 'team_id'
       AND EXISTS (SELECT 1 FROM register_fields g
                    WHERE g.register_key = 'optical_fiber' AND g.code = 'team_id');
    UPDATE register_fields SET register_key = 'optical_fiber'
     WHERE register_key = 'hlc' AND code = 'team_id';
    INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
    SELECT 'optical_fiber', 'team_id', 'Team', 'الفريق', 'external_team', false, false, false, NULL::jsonb, false, 'Status and team', 51
     WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'optical_fiber')
       AND NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = 'optical_fiber' AND f.code = 'team_id');
  END IF;

  -- Stored settings values that carry register keys (auto-fill, derive, expiry, ready-notice).
  IF to_regclass('public.settings') IS NOT NULL THEN
    DELETE FROM public.settings s
     WHERE s.key = 'gecol.order_warnings'
       AND EXISTS (SELECT 1 FROM public.settings t WHERE t.key = 'grid_power.order_warnings');
    UPDATE public.settings SET key = 'grid_power.order_warnings' WHERE key = 'gecol.order_warnings';
    UPDATE public.settings
       SET value = replace(replace(replace(replace(replace(replace(replace(replace(
             value::text,
             '"register_key": "hlc"', '"register_key": "optical_fiber"'),
             '"register_key":"hlc"', '"register_key":"optical_fiber"'),
             '"register_key": "gecol"', '"register_key": "grid_power"'),
             '"register_key":"gecol"', '"register_key":"grid_power"'),
             '"target_register": "hlc"', '"target_register": "optical_fiber"'),
             '"target_register": "gecol"', '"target_register": "grid_power"'),
             '"equals": "HLC"', '"equals": "OPTICAL_FIBER"'),
             '"message_key": "hlc_ready"', '"message_key": "generic"')::jsonb
     WHERE key IN ('registers.link_derive', 'derive.rules', 'registers.ready_notify')
       AND value::text ~ '(gecol|hlc|HLC)';
    UPDATE public.settings
       SET value = replace(replace(value::text,
             '"gecol": {', '"grid_power": {'),
             '"hlc": {', '"optical_fiber": {')::jsonb
     WHERE key = 'expiry.radar' AND value::text ~ '"(gecol|hlc)":';
  END IF;

  -- 9639/9642/9653: the settings-registry catalogue.
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    DELETE FROM settings_registry r
     WHERE r.key = 'gecol.order_warnings'
       AND EXISTS (SELECT 1 FROM settings_registry t WHERE t.key = 'grid_power.order_warnings');
    UPDATE settings_registry
       SET key = 'grid_power.order_warnings',
           group_name = 'grid_power',
           owner_door = 'admin_save_grid_power_order_warnings',
           screen = '/settings/grid-power-order-warnings'
     WHERE key = 'gecol.order_warnings';
    UPDATE settings_registry
       SET owner_door = 'admin_save_grid_power_order_warnings'
     WHERE owner_door = 'admin_save_gecol_order_warnings';
    UPDATE settings_registry
       SET screen = '/settings/grid-power-order-warnings'
     WHERE screen = '/settings/gecol-order-warnings';
    UPDATE settings_registry SET group_name = 'grid_power' WHERE group_name = 'gecol';
    UPDATE settings_registry
       SET default_value = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
             default_value::text,
             '"target_register": "gecol"', '"target_register": "grid_power"'),
             '"target_register": "hlc"', '"target_register": "optical_fiber"'),
             '"gecol_procurement_contractor"', '"grid_power_procurement_contractor"'),
             '"procurement_hlc_ready"', '"procurement_optical_fiber_ready"'),
             '"equals": "HLC"', '"equals": "OPTICAL_FIBER"'),
             '"message_key": "hlc_ready"', '"message_key": "generic"'),
             '"gecol": {', '"grid_power": {'),
             '"hlc": {', '"optical_fiber": {'),
             '"register_key": "hlc"', '"register_key": "optical_fiber"'),
             '"register_key": "gecol"', '"register_key": "grid_power"')::jsonb
     WHERE default_value::text ~ '(gecol|hlc|HLC)';
    UPDATE settings_registry
       SET description = replace(replace(description, 'GECOL', 'Grid power'), 'HLC', 'Optical fiber')
     WHERE description ~ '(GECOL|HLC)';
  END IF;
END $fix$;

-- Templates pick up the team field exactly as 8022 intended.
DO $tpl$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'tpl_sync_all') THEN
    PERFORM public.tpl_sync_all();
  END IF;
END $tpl$;

-- 9998 door, renamed function: the same user-tier door 9998 applied to its list, patched in place
-- on the stored definition of optical_fiber_c3_close (skipped when absent or already carrying it).
DO $door$
DECLARE
  f record;
  def text;
  pos integer;
  door text;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname, p.oid::regprocedure AS sig, l.lanname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang
     WHERE n.nspname = 'public' AND p.proname = 'optical_fiber_c3_close'
     ORDER BY p.oid
  LOOP
    def := pg_get_functiondef(f.oid);
    IF position('door rule (9998' IN def) > 0 THEN CONTINUE; END IF;
    door := E'\n  -- door rule (9998, tighten only): a signed-in person, the signed job (via = job with a job_name) or the migration session; a bare session is refused.'
         || E'\n  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()'
         || E'\n     AND (public.app_ctx_get(''via'') IS DISTINCT FROM ''job'' OR public.app_ctx_get(''job_name'') IS NULL) THEN'
         || format(E'\n    RAISE EXCEPTION ''%s: sign in or job context required'' USING ERRCODE = ''insufficient_privilege'';', f.proname)
         || E'\n  END IF;';
    def := replace(def, ', ''pg_temp''', '');
    IF f.lanname = 'plpgsql' THEN
      pos := position('AS $function$' IN def);
      IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
      pos := pos + position('BEGIN' IN substr(def, pos)) - 1;
      IF pos < position('AS $function$' IN def) THEN RAISE EXCEPTION '%: the BEGIN anchor was not found', f.proname; END IF;
      def := left(def, pos + 4) || door || substr(def, pos + 5);
    ELSIF f.lanname = 'sql' THEN
      pos := position('AS $function$' IN def);
      IF pos = 0 THEN RAISE EXCEPTION '%: the body anchor was not found', f.proname; END IF;
      def := left(def, pos - 1) || 'AS $function$'
             || format(E'\n  -- door rule (9998, tighten only): guard first, original statement after.\n  SELECT public.definer_door_guard(%L, %L);', 'user', f.proname)
             || substr(def, pos + length('AS $function$'));
    ELSE
      RAISE EXCEPTION '%: language % cannot carry the door rule', f.proname, f.lanname;
    END IF;
    EXECUTE def;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
  END LOOP;
END $door$;

-- 999711 (centralization de-mix) sorts after 7500 and named the pre-rename
-- keys, so its optical fiber declarations never landed: the single-source
-- rules, the matrix-only flags and the deprecated request fields are
-- applied here under the generic names, exactly as 999711 intended.
UPDATE register_definitions
   SET rules = rules || '{"offline_allowed": false, "matrix_only": true}'::jsonb
 WHERE register_key = 'procurement_optical_fiber';
UPDATE register_fields SET deprecated_by = 'procurement'
 WHERE register_key = 'optical_fiber'
   AND code IN ('pr_no', 'optical_fiber_approval_date', 'procurement_record_id', 'request_no', 'request_date');
UPDATE register_definitions d
   SET rules = d.rules || v.extra
  FROM (VALUES
    ('optical_fiber', '{"single_source": {"fiber_execution": "optical_fiber", "purchase_request": "procurement", "matrix_row": "procurement_optical_fiber"}}'::jsonb),
    ('procurement_optical_fiber', '{"single_source": {"matrix_row_only": "procurement_optical_fiber", "purchase_request": "procurement", "fiber_execution": "optical_fiber"}}'::jsonb)
  ) AS v(register_key, extra)
 WHERE d.register_key = v.register_key;

-- 999691 sorts after 7500 and re-locked the pre-rename role codes: protect the
-- generic names instead, keeping QA_ASSURANCE and every other locked code.
CREATE OR REPLACE FUNCTION role_code_protected(p text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT p = ANY (ARRAY['PM','RFD_ACQ_TL','CW_TL','TE_TL','INV_SUP','PROJ_SUPPORT','MANAGEMENT','RF_ENG','MW_ENG','ACQ_TEAM','POWER_ENG',
    'GRID_POWER_TEAM','OPTICAL_FIBER_TEAM','SITE_ENG_CW','SITE_ENG_TE','HOTO_ENG','PROC_TEAM','QC_GENERAL','FLEET_DISPATCHER','FIN_OFFICER','FIN_ADVISOR','QA_ASSURANCE'])
$$;
