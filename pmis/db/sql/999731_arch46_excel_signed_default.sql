-- ARCH46-26 (2026-12-21): a signed Excel template identity is mandatory by default.
-- Before: require_signed_template defaulted off and allow_legacy_unsigned on, so an unsigned
-- (or foreign) template workbook was accepted by default. Now both defaults flip in
-- excel_security_cfg(), and a stored setting still carrying the exact old pair
-- (false/true) moves to the new pair (true/false); every other stored key is untouched.
-- An admin may still relax both switches explicitly afterwards in
-- Settings > Data > Imports > Excel security (reason + If-Match + audit, unchanged).
-- The identity check already runs before any row is read on every template surface, so a
-- refused file writes nothing. Numbered 999731: renumbered from 99973 on 2026-12-25 (item 33; 99973 keeper is pmo_settings_digest_doors on main; earlier renumbered from 99996 on union with main 2026-12-23, that number is state_kind_colours on main); 999731 verified free on main, in the main registry and among carriers active since 2026-12-23; sorts after 10920/9976, whose cfg default it patches in place, and before the 9998 definer-door patch in lexicographic order.
DO $$
DECLARE
  d text;
  d2 text;
BEGIN
  SELECT pg_get_functiondef('public.excel_security_cfg()'::regprocedure) INTO d;
  d2 := replace(d, '"require_signed_template": false, "allow_legacy_unsigned": true',
                   '"require_signed_template": true, "allow_legacy_unsigned": false');
  IF d2 = d AND position('"require_signed_template": true, "allow_legacy_unsigned": false' IN d) = 0 THEN
    RAISE EXCEPTION 'excel_security_cfg(): the signed-template defaults were not found';
  END IF;
  IF d2 <> d THEN EXECUTE d2; END IF;
END $$;

UPDATE public.settings
   SET value = value || '{"require_signed_template": true, "allow_legacy_unsigned": false}'::jsonb,
       updated_at = now()
 WHERE key = 'imports.excel_security'
   AND value -> 'require_signed_template' = 'false'::jsonb
   AND value -> 'allow_legacy_unsigned' = 'true'::jsonb;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('arch46_excel_signed_default_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'imports.excel_security',
          'require_signed_template', true, 'allow_legacy_unsigned', false),
        'ARCH46-26: signed Excel template identity mandatory by default (migration 999731); an admin may relax it explicitly in Settings.');
