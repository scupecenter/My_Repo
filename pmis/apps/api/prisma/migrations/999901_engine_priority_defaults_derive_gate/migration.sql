-- 999901 (item 29): one canonical engine priority in the database too, and
-- the tower switch governs derive_rules at read time.
--
-- WHAT. The four engines have one priority everywhere: link_triggers 10,
-- derive_rules 20, automation_flows 30, alert_rules 40 (the TypeScript
-- AUTOMATION_ENGINE_PRIORITY / tower defaults). Migration 99962 seeded the
-- reverse defaults in automation_tower_cfg(), so a database that never
-- customised the tower dispatched in the old order while the code claimed
-- the canonical one. This migration (1) makes the cfg defaults canonical,
-- (2) rewrites a stored tower setting / registry default only when its
-- priorities are exactly the old seeded set (a customised priority is an
-- admin decision and is never touched), and (3) gates derive_values() on
-- the tower master and derive_rules switches, so switching derive off in
-- the tower suppresses derived values exactly as dispatch suppresses a
-- switched-off daily engine. No table, no grant or permission change;
-- function owners and grants are restated exactly as in 0363/99962.
-- Mirror: db/sql/999901_engine_priority_defaults_derive_gate.sql (identical).

-- (1) Canonical cfg defaults (link 10, derive 20, automation 30, alert 40).
CREATE OR REPLACE FUNCTION automation_tower_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; e jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'automation.control_tower';
  e := coalesce(v -> 'engines', '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'silent_enabled', coalesce((v ->> 'silent_enabled')::boolean, true),
    'notify_admins', coalesce((v ->> 'notify_admins')::boolean, true),
    'heartbeat_stale_minutes', least(greatest(coalesce((v ->> 'heartbeat_stale_minutes')::int, 180), 5), 10080),
    'success_stale_hours', least(greatest(coalesce((v ->> 'success_stale_hours')::int, 48), 1), 720),
    'connector_stale_hours', least(greatest(coalesce((v ->> 'connector_stale_hours')::int, 48), 1), 720),
    'alert_repeat_hours', least(greatest(coalesce((v ->> 'alert_repeat_hours')::int, 24), 1), 720),
    'scan_interval_minutes', least(greatest(coalesce((v ->> 'scan_interval_minutes')::int, 15), 1), 1440),
    'engines', jsonb_build_object(
      'automation_flows', jsonb_build_object('enabled', coalesce((e -> 'automation_flows' ->> 'enabled')::boolean, true), 'priority', least(greatest(coalesce((e -> 'automation_flows' ->> 'priority')::int, 30), 1), 999)),
      'alert_rules', jsonb_build_object('enabled', coalesce((e -> 'alert_rules' ->> 'enabled')::boolean, true), 'priority', least(greatest(coalesce((e -> 'alert_rules' ->> 'priority')::int, 40), 1), 999)),
      'derive_rules', jsonb_build_object('enabled', coalesce((e -> 'derive_rules' ->> 'enabled')::boolean, true), 'priority', least(greatest(coalesce((e -> 'derive_rules' ->> 'priority')::int, 20), 1), 999)),
      'link_triggers', jsonb_build_object('enabled', coalesce((e -> 'link_triggers' ->> 'enabled')::boolean, true), 'priority', least(greatest(coalesce((e -> 'link_triggers' ->> 'priority')::int, 10), 1), 999))));
END $$;

-- (2) Stored settings still carrying exactly the old seeded priorities
-- move to the canonical set; any customised value is left alone.
UPDATE public.settings
SET value = jsonb_set(value, '{engines}', '{"link_triggers": {"enabled": true, "priority": 10}, "derive_rules": {"enabled": true, "priority": 20}, "automation_flows": {"enabled": true, "priority": 30}, "alert_rules": {"enabled": true, "priority": 40}}'::jsonb),
    updated_at = now()
WHERE key = 'automation.control_tower'
  AND value -> 'engines' = '{"automation_flows": {"enabled": true, "priority": 10}, "alert_rules": {"enabled": true, "priority": 20}, "derive_rules": {"enabled": true, "priority": 30}, "link_triggers": {"enabled": true, "priority": 40}}'::jsonb;

UPDATE public.settings_registry
SET default_value = jsonb_set(default_value, '{engines}', '{"link_triggers": {"enabled": true, "priority": 10}, "derive_rules": {"enabled": true, "priority": 20}, "automation_flows": {"enabled": true, "priority": 30}, "alert_rules": {"enabled": true, "priority": 40}}'::jsonb)
WHERE key = 'automation.control_tower'
  AND default_value -> 'engines' = '{"automation_flows": {"enabled": true, "priority": 10}, "alert_rules": {"enabled": true, "priority": 20}, "derive_rules": {"enabled": true, "priority": 30}, "link_triggers": {"enabled": true, "priority": 40}}'::jsonb;

-- (3) derive_values() under the tower switch (body otherwise as 0363).
CREATE OR REPLACE FUNCTION derive_values(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; rule jsonb; rec record; src record; val jsonb; res jsonb := '{}'::jsonb; used text[] := ARRAY[]::text[]; k text; actor uuid := public.app_actor();
BEGIN
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN res; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN res; END IF;
  -- Item 29: the tower master/per-engine switch governs derive too. A
  -- switched-off derive engine shows no derived value, exactly as a
  -- switched-off daily engine is suppressed at dispatch.
  IF coalesce((public.automation_tower_cfg() ->> 'enabled')::boolean, true) IS NOT TRUE
     OR coalesce((public.automation_tower_cfg() -> 'engines' -> 'derive_rules' ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    RETURN res;
  END IF;
  FOR rec IN
    SELECT r.id, r.register_key, r.site_id, r.data FROM public.register_records r
    WHERE r.id = ANY (p_ids) AND public.app_region_read(r.is_global, r.region_id)
  LOOP
    FOR rule IN SELECT * FROM jsonb_array_elements(cfg -> 'rules') LOOP
      IF coalesce((rule ->> 'enabled')::boolean, true) IS NOT TRUE OR rule ->> 'target_register' <> rec.register_key THEN CONTINUE; END IF;
      val := NULL; src := NULL;
      IF rule ->> 'source' = 'external_party' THEN
        SELECT s.id, p.id AS pid, p.name, p.type::text AS ptype INTO src
          FROM public.register_records s JOIN public.external_parties p ON p.id = s.external_party_id
          WHERE s.register_key = rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
            AND ((coalesce(rule ->> 'link_field', '') <> '' AND (rec.data ->> (rule ->> 'link_field')) ~ '^[0-9a-f-]{36}$' AND (s.id::text = rec.data ->> (rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (rule ->> 'link_field')))
                 OR ((coalesce(rule ->> 'link_field', '') = '' OR coalesce((rule ->> 'site_fallback')::boolean, false)) AND rec.site_id IS NOT NULL AND s.site_id = rec.site_id))
          ORDER BY (coalesce(rule ->> 'link_field', '') <> '' AND (s.id::text = rec.data ->> (rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (rule ->> 'link_field'))) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
        IF src.id IS NOT NULL THEN val := jsonb_build_object('id', src.pid::text, 'name', src.name, 'type', src.ptype); END IF;
      ELSE
        SELECT s.id, s.data -> (rule ->> 'source') AS v INTO src
          FROM public.register_records s
          WHERE s.register_key = rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
            AND coalesce(s.data ->> (rule ->> 'source'), '') <> ''
            AND ((coalesce(rule ->> 'link_field', '') <> '' AND (rec.data ->> (rule ->> 'link_field')) ~ '^[0-9a-f-]{36}$' AND (s.id::text = rec.data ->> (rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (rule ->> 'link_field')))
                 OR ((coalesce(rule ->> 'link_field', '') = '' OR coalesce((rule ->> 'site_fallback')::boolean, false)) AND rec.site_id IS NOT NULL AND s.site_id = rec.site_id))
          ORDER BY (coalesce(rule ->> 'link_field', '') <> '' AND (s.id::text = rec.data ->> (rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (rule ->> 'link_field'))) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
        IF src.id IS NOT NULL THEN val := src.v; END IF;
      END IF;
      IF val IS NOT NULL THEN
        res := jsonb_set(res, ARRAY[rec.id::text], coalesce(res -> rec.id::text, '{}'::jsonb) || jsonb_build_object(rule ->> 'output', val), true);
        IF NOT (rule ->> 'key') = ANY (used) THEN used := used || (rule ->> 'key'); END IF;
      END IF;
    END LOOP;
  END LOOP;
  -- audit: a person reading a value taken from another register is logged once per rule per 10 minutes (lists do not flood the log)
  IF actor IS NOT NULL THEN
    FOREACH k IN ARRAY used LOOP
      IF NOT EXISTS (SELECT 1 FROM public.audit_log a WHERE a.action = 'derive_disclosed' AND a.entity_id = k AND a.actor_id = actor AND a.at > now() - interval '10 minutes') THEN
        PERFORM public.log_audit_write('derive_disclosed', 'setting', k, NULL,
          jsonb_build_object('rule', k, 'records_read', (SELECT count(*) FROM jsonb_object_keys(res))), 'derive value shown from another register');
      END IF;
    END LOOP;
  END IF;
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_tower_cfg()', 'derive_values(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
