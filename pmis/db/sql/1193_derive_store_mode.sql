-- 1193 (LH-14, derive store mode): a derive rule (migration 0363, setting derive.rules) gets a mode, `show` (default, as today: computed on read, never stored) or
-- `store` (the value is kept in derive_stored and refreshed when a target or source record changes, so a list can sort and filter on it later).
-- Additive: every existing rule is `show`; the key is optional. No permission or grant of a role changes. A value that must stay view-only is simply left in `show`.
--   1. derive_compute(rule, record): the one place that finds the source value of a rule (moved out of derive_values, no second copy).
--   2. derive_values(ids): the same reader and disclosure audit as before; a `store` rule reads derive_stored (after refreshing the queued targets asked about).
--   3. derive_stored / derive_events: the stored value per (rule, target record entity) and the dirty queue, filled by triggers on register_records and on the setting.
--   4. derive_refresh(entities, limit): drains the queue (hourly job tick and on read).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE derive_stored (
  rule_key      text NOT NULL,
  target_entity uuid NOT NULL,
  value         jsonb NOT NULL,
  computed_at   timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_key, target_entity)
);
CREATE INDEX derive_stored_entity ON derive_stored (target_entity);
CREATE TABLE derive_events (
  rule_key      text NOT NULL,
  target_entity uuid NOT NULL,
  queued_at     timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_key, target_entity)
);
-- Row-level security on and FORCEd. No policy for the application roles: reached only through the definer doors (owner pmis_definer, which gets its
-- own policy below so FORCE does not lock out derive_refresh) and the reset owner (BYPASSRLS). sham_app/pmis_app have no grant on them (app_grants.sql).
ALTER TABLE derive_stored ENABLE ROW LEVEL SECURITY;
ALTER TABLE derive_stored FORCE ROW LEVEL SECURITY;
ALTER TABLE derive_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE derive_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON derive_stored FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
CREATE POLICY rls_seed_write ON derive_events FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    CREATE POLICY rls_definer ON derive_stored FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
    CREATE POLICY rls_definer ON derive_events FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
COMMENT ON TABLE derive_stored IS '1193 (LH-14): stored values of the derive rules in mode store. Written only by derive_refresh().';
COMMENT ON TABLE derive_events IS '1193 (LH-14): targets whose stored derive value needs a recompute (dirty queue).';

-- 1. The match of one rule for one target record (the logic of 0363, unchanged).
CREATE OR REPLACE FUNCTION derive_compute(p_rule jsonb, rec public.register_records) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE src record; val jsonb := NULL;
BEGIN
  IF p_rule ->> 'source' = 'external_party' THEN
    SELECT s.id, p.id AS pid, p.name, p.type::text AS ptype INTO src
      FROM public.register_records s JOIN public.external_parties p ON p.id = s.external_party_id
      WHERE s.register_key = p_rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
        AND ((coalesce(p_rule ->> 'link_field', '') <> '' AND (rec.data ->> (p_rule ->> 'link_field')) ~ '^[0-9a-f-]{36}$' AND (s.id::text = rec.data ->> (p_rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (p_rule ->> 'link_field')))
             OR ((coalesce(p_rule ->> 'link_field', '') = '' OR coalesce((p_rule ->> 'site_fallback')::boolean, false)) AND rec.site_id IS NOT NULL AND s.site_id = rec.site_id))
      ORDER BY (coalesce(p_rule ->> 'link_field', '') <> '' AND (s.id::text = rec.data ->> (p_rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (p_rule ->> 'link_field'))) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
    IF src.id IS NOT NULL THEN val := jsonb_build_object('id', src.pid::text, 'name', src.name, 'type', src.ptype); END IF;
  ELSE
    SELECT s.id, s.data -> (p_rule ->> 'source') AS v INTO src
      FROM public.register_records s
      WHERE s.register_key = p_rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
        AND coalesce(s.data ->> (p_rule ->> 'source'), '') <> ''
        AND ((coalesce(p_rule ->> 'link_field', '') <> '' AND (rec.data ->> (p_rule ->> 'link_field')) ~ '^[0-9a-f-]{36}$' AND (s.id::text = rec.data ->> (p_rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (p_rule ->> 'link_field')))
             OR ((coalesce(p_rule ->> 'link_field', '') = '' OR coalesce((p_rule ->> 'site_fallback')::boolean, false)) AND rec.site_id IS NOT NULL AND s.site_id = rec.site_id))
      ORDER BY (coalesce(p_rule ->> 'link_field', '') <> '' AND (s.id::text = rec.data ->> (p_rule ->> 'link_field') OR s.entity_id::text = rec.data ->> (p_rule ->> 'link_field'))) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
    IF src.id IS NOT NULL THEN val := src.v; END IF;
  END IF;
  RETURN val;
END $$;

-- 4. Drain the queue (p_entities NULL = any). Returns how many targets were recomputed.
-- The drain itself, called by the gated door and by derive_values (the read path recomputes what is queued). No grant to pmis_app:
-- the two callers reach it as the definer owner.
CREATE OR REPLACE FUNCTION derive_refresh_worker(p_entities uuid[], p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; e record; rule jsonb; rec public.register_records; val jsonb; n integer := 0;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  FOR e IN SELECT q.rule_key, q.target_entity FROM public.derive_events q WHERE p_entities IS NULL OR q.target_entity = ANY (p_entities)
            ORDER BY q.queued_at LIMIT greatest(coalesce(p_limit, 500), 1) FOR UPDATE SKIP LOCKED LOOP
    SELECT r INTO rule FROM jsonb_array_elements(coalesce(cfg -> 'rules', '[]'::jsonb)) r
     WHERE r ->> 'key' = e.rule_key AND r ->> 'mode' = 'store' AND coalesce((r ->> 'enabled')::boolean, true) LIMIT 1;
    val := NULL;
    IF rule IS NOT NULL THEN
      SELECT * INTO rec FROM public.register_records x WHERE x.entity_id = e.target_entity AND x.register_key = rule ->> 'target_register' AND x.state <> 'voided'
       ORDER BY x.is_current DESC, x.version_no DESC LIMIT 1;
      IF FOUND THEN val := public.derive_compute(rule, rec); END IF;
    END IF;
    IF val IS NULL THEN DELETE FROM public.derive_stored WHERE rule_key = e.rule_key AND target_entity = e.target_entity;
    ELSE
      INSERT INTO public.derive_stored (rule_key, target_entity, value, computed_at) VALUES (e.rule_key, e.target_entity, val, now())
      ON CONFLICT (rule_key, target_entity) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at;
    END IF;
    DELETE FROM public.derive_events WHERE rule_key = e.rule_key AND target_entity = e.target_entity;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION derive_refresh(p_entities uuid[], p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'notification_policy' THEN RAISE EXCEPTION 'not the notification_policy job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: the named signed job
  RETURN public.derive_refresh_worker(p_entities, p_limit);
END $$;

-- 2. The reader (0363 text, with the stored branch and the shared match).
CREATE OR REPLACE FUNCTION derive_values(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; rule jsonb; rec public.register_records; val jsonb; res jsonb := '{}'::jsonb; used text[] := ARRAY[]::text[]; k text; actor uuid := public.app_actor(); ents uuid[];
BEGIN
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN res; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN res; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(cfg -> 'rules') r WHERE r ->> 'mode' = 'store') THEN
    SELECT array_agg(x.entity_id) INTO ents FROM public.register_records x WHERE x.id = ANY (p_ids);
    PERFORM public.derive_refresh_worker(ents, 500);
  END IF;
  FOR rec IN
    SELECT r.* FROM public.register_records r
    WHERE r.id = ANY (p_ids) AND public.app_region_read(r.is_global, r.region_id)
  LOOP
    FOR rule IN SELECT * FROM jsonb_array_elements(cfg -> 'rules') LOOP
      IF coalesce((rule ->> 'enabled')::boolean, true) IS NOT TRUE OR rule ->> 'target_register' <> rec.register_key THEN CONTINUE; END IF;
      IF rule ->> 'mode' = 'store' THEN
        SELECT s.value INTO val FROM public.derive_stored s WHERE s.rule_key = rule ->> 'key' AND s.target_entity = rec.entity_id;
      ELSE
        val := public.derive_compute(rule, rec);
      END IF;
      IF val IS NOT NULL THEN
        res := jsonb_set(res, ARRAY[rec.id::text], coalesce(res -> rec.id::text, '{}'::jsonb) || jsonb_build_object(rule ->> 'output', val), true);
        IF NOT (rule ->> 'key') = ANY (used) THEN used := used || (rule ->> 'key'); END IF;
      END IF;
      val := NULL;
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

-- 3. Queue: a change of a target or source record, and a change of the rules.
CREATE OR REPLACE FUNCTION derive_enqueue_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; rule jsonb; reg text := coalesce(NEW.register_key, OLD.register_key); ent uuid := coalesce(NEW.entity_id, OLD.entity_id);
        sid uuid := coalesce(NEW.site_id, OLD.site_id); rid uuid := coalesce(NEW.id, OLD.id);
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN NULL; END IF;
  FOR rule IN SELECT r FROM jsonb_array_elements(cfg -> 'rules') r WHERE r ->> 'mode' = 'store' AND coalesce((r ->> 'enabled')::boolean, true) LOOP
    IF rule ->> 'target_register' = reg THEN
      INSERT INTO public.derive_events (rule_key, target_entity) VALUES (rule ->> 'key', ent) ON CONFLICT DO NOTHING;
    END IF;
    IF rule ->> 'source_register' = reg THEN
      INSERT INTO public.derive_events (rule_key, target_entity)
      SELECT DISTINCT rule ->> 'key', t.entity_id FROM public.register_records t
       WHERE t.register_key = rule ->> 'target_register'
         AND ((sid IS NOT NULL AND t.site_id = sid)
              OR (coalesce(rule ->> 'link_field', '') <> '' AND (t.data ->> (rule ->> 'link_field')) IN (ent::text, rid::text)))
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER derive_enqueue AFTER INSERT OR UPDATE OR DELETE ON register_records FOR EACH ROW EXECUTE FUNCTION derive_enqueue_trg();

CREATE OR REPLACE FUNCTION derive_rules_changed_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rule jsonb;
BEGIN
  DELETE FROM public.derive_stored s WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(NEW.value -> 'rules', '[]'::jsonb)) r WHERE r ->> 'key' = s.rule_key AND r ->> 'mode' = 'store');
  DELETE FROM public.derive_events s WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(NEW.value -> 'rules', '[]'::jsonb)) r WHERE r ->> 'key' = s.rule_key AND r ->> 'mode' = 'store');
  FOR rule IN SELECT r FROM jsonb_array_elements(coalesce(NEW.value -> 'rules', '[]'::jsonb)) r WHERE r ->> 'mode' = 'store' AND coalesce((r ->> 'enabled')::boolean, true) LOOP
    DELETE FROM public.derive_stored WHERE rule_key = rule ->> 'key';
    INSERT INTO public.derive_events (rule_key, target_entity)
    SELECT DISTINCT rule ->> 'key', t.entity_id FROM public.register_records t WHERE t.register_key = rule ->> 'target_register' ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER derive_rules_changed AFTER INSERT OR UPDATE ON settings FOR EACH ROW WHEN (NEW.key = 'derive.rules') EXECUTE FUNCTION derive_rules_changed_trg();

-- The writer accepts the optional `mode` (patched in place; the rest of 0363 is unchanged).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_derive_rules(jsonb,text,integer)'::regprocedure);
  IF position('''mode''' IN def) = 0 THEN
    IF position('''link_field'', ''site_fallback'')' IN def) = 0 OR position('      IF r ? ''site_fallback'' AND' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_derive_rules: the expected text was not found'; END IF;
    def := replace(def, '''link_field'', ''site_fallback'')', '''link_field'', ''site_fallback'', ''mode'')');
    def := replace(def, '      IF r ? ''site_fallback'' AND',
      '      IF r ? ''mode'' AND (jsonb_typeof(r -> ''mode'') <> ''string'' OR (r ->> ''mode'') NOT IN (''show'', ''store'')) THEN errs := errs || public.reg_err_item(''/rules/'' || i || ''/mode'', ''invalid'', ''show or store.''); END IF;'
      || E'\n      IF r ? ''site_fallback'' AND');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE derive_stored OWNER TO pmis_definer;
  ALTER TABLE derive_events OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['derive_compute(jsonb,public.register_records)', 'derive_refresh(uuid[],integer)', 'derive_refresh_worker(uuid[],integer)', 'derive_enqueue_trg()', 'derive_rules_changed_trg()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  REVOKE ALL ON derive_stored, derive_events FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON derive_stored, derive_events TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION public.derive_refresh(uuid[], integer) TO pmis_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.derive_stored, public.derive_events TO pmis_reset_owner; END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''derive_stored''' IN def) = 0 THEN
    IF position('''link_types'', ''record_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the link_types entry was not found'; END IF;
    def := replace(def, '''link_types'', ''record_links''', '''link_types'', ''record_links'', ''derive_stored'', ''derive_events''');
  END IF;
  EXECUTE def;
END $$;
