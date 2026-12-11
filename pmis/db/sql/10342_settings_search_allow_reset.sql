-- 10342_settings_search_allow_reset (contract 0.15.10342, C2-3): the gate key settings.allow_system_reset joins the deep-search catalogue.
-- Mirror: apps/api/prisma/migrations/10342_settings_search_allow_reset/migration.sql (kept identical).
--
-- The catalogue settings_search_catalogue() (migration 10341) is patched in place from its own live body (the rows already there, including those of
-- other groups, stay as they are) and is skipped when the key is already in it. Same owner and grants (CREATE OR REPLACE keeps them). This migration
-- is numbered after 10341 on purpose: on a fresh install it runs after the catalogue exists; on a database that already has 10341 it patches it.
-- No table, no RLS change, no role, no permission key, no grant.

DO $body$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.settings_search_catalogue()'::regprocedure);
  IF position('settings.allow_system_reset' IN def) > 0 THEN RETURN; END IF;
  IF def !~ '\n  \) AS c\(key, group_name, section, admin_only, title_en, title_ar, desc_en, desc_ar, synonyms_en, synonyms_ar\)' THEN
    RAISE EXCEPTION 'settings_search_catalogue has an unexpected shape';
  END IF;
  def := regexp_replace(def, '\n  \) AS c\(key',
    ',
    (''settings.allow_system_reset'', ''data'', ''values'', true, ''Allow system reset'', ''السماح بإعادة تعيين النظام'', ''Whether a System Admin may reset all settings at once.'', ''ما إذا كان بإمكان مسؤول النظام إعادة تعيين كل الإعدادات دفعة واحدة.'', ''reset system allow'', ''إعادة تعيين النظام سماح'')
  ) AS c(key');
  EXECUTE def;
END $body$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_search_catalogue_allow_reset_applied', 'workflow', NULL,
        jsonb_build_object('settings_search_catalogue', 'settings.allow_system_reset added to the deep-search catalogue'),
        'Deep-search catalogue: the system-reset gate key (migration 10342, contract 0.15.10342).');
