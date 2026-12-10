-- 1192 (LH-7, stored roll-up values): a number or date a record carries about the records that link to it (count, sum, min, max, latest, percent done),
-- kept in a table so a list can sort and filter on it later. Additive only: no existing table, policy, grant or permission rule changes.
--   1. rollup_defs: the definitions, edited in Settings > Registers > Roll-ups (admin_save_rollup_def). A definition names the host register, the register
--      that holds the link field (one of the declared register_links that points at the host), the function and the field it reads.
--   2. rollup_values: the stored value per (definition, host record), with the time it was computed.
--   3. rollup_events: the dirty queue. A cheap trigger on register_records queues the hosts a change touches (new and old link target); rollup_refresh()
--      recomputes the queued hosts, in the hourly job tick and also when a reader asks for a host with a queued event, so a shown value is never behind.
--   4. rollup_values_for(ids): the values a record shows (dto.derived next to derive_values). Read rule: the caller must read the host record AND hold the
--      view right of the source register for all regions, else the value is withheld (an aggregate would otherwise tell more than the caller may see).
-- Reuses: register_links (declarations), register_records, the settings write pattern (reason, audit), the data reset plan, the jobs tick.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE rollup_defs (
  code            text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_en         text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 2 AND 100),
  name_ar         text,
  host_register   text NOT NULL REFERENCES register_definitions (register_key) ON UPDATE CASCADE ON DELETE RESTRICT,
  source_register text NOT NULL REFERENCES register_definitions (register_key) ON UPDATE CASCADE ON DELETE RESTRICT,
  link_field      text NOT NULL,
  agg             text NOT NULL CHECK (agg IN ('count', 'sum', 'min', 'max', 'latest', 'percent_done')),
  value_field     text CHECK (value_field IS NULL OR value_field ~ '^[a-z][a-z0-9_]{0,40}$'),
  include_states  text[] NOT NULL DEFAULT ARRAY['approved']::text[],
  is_active       boolean NOT NULL DEFAULT true,
  sort_order      integer NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  updated_at      timestamptz(6) NOT NULL DEFAULT now(),
  updated_by      uuid,
  FOREIGN KEY (source_register, link_field) REFERENCES register_links (register_key, field_code) ON UPDATE CASCADE ON DELETE CASCADE,
  CHECK (agg IN ('count', 'percent_done') OR value_field IS NOT NULL),
  CHECK (include_states <@ ARRAY['entry', 'in_review', 'in_approval', 'approved']::text[] AND cardinality(include_states) >= 1)
);
COMMENT ON TABLE rollup_defs IS '1192 (LH-7): stored roll-up definitions. Edited in Settings > Registers > Roll-ups through admin_save_rollup_def.';

CREATE TABLE rollup_values (
  def_code     text NOT NULL REFERENCES rollup_defs (code) ON UPDATE CASCADE ON DELETE CASCADE,
  host_entity  uuid NOT NULL,
  value        jsonb,
  source_count integer NOT NULL DEFAULT 0,
  computed_at  timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (def_code, host_entity)
);
CREATE INDEX rollup_values_host ON rollup_values (host_entity);
COMMENT ON TABLE rollup_values IS '1192 (LH-7): the stored roll-up value per definition and host record (entity id). Written only by rollup_refresh().';

CREATE TABLE rollup_events (
  def_code    text NOT NULL REFERENCES rollup_defs (code) ON UPDATE CASCADE ON DELETE CASCADE,
  host_entity uuid NOT NULL,
  queued_at   timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (def_code, host_entity)
);
COMMENT ON TABLE rollup_events IS '1192 (LH-7): hosts whose roll-up needs a recompute (dirty queue). One row per host and definition.';
-- Row-level security on, no policy: the tables are reached only through the definer doors below (owner pmis_definer, BYPASSRLS) and the reset owner (BYPASSRLS).
-- Same pattern as marketplace_releases (9401). sham_app/pmis_app have no grant on them (app_grants.sql).
ALTER TABLE rollup_defs ENABLE ROW LEVEL SECURITY;
ALTER TABLE rollup_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE rollup_events ENABLE ROW LEVEL SECURITY;

-- Queue the hosts a change of a source record touches.
CREATE OR REPLACE FUNCTION rollup_enqueue_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d record; h text;
BEGIN
  FOR d IN SELECT code, link_field FROM public.rollup_defs WHERE is_active AND source_register = coalesce(NEW.register_key, OLD.register_key) LOOP
    FOREACH h IN ARRAY ARRAY[CASE WHEN TG_OP <> 'DELETE' THEN NEW.data ->> d.link_field END, CASE WHEN TG_OP <> 'INSERT' THEN OLD.data ->> d.link_field END] LOOP
      IF h ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        INSERT INTO public.rollup_events (def_code, host_entity) VALUES (d.code, h::uuid) ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER rollup_enqueue AFTER INSERT OR UPDATE OR DELETE ON register_records FOR EACH ROW EXECUTE FUNCTION rollup_enqueue_trg();

-- One value: the latest non-voided version of each linked source record decides.
CREATE OR REPLACE FUNCTION rollup_compute(p_code text, p_host uuid, OUT o_value jsonb, OUT o_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: internal reader. No EXECUTE for the application role (granted only to the definer owner); reached only from rollup_refresh_worker and rollup_values_for, which carry the signed-in-actor or signed-job check.
DECLARE d public.rollup_defs%ROWTYPE; n integer; acc numeric; t text; num boolean;
BEGIN
  SELECT * INTO d FROM public.rollup_defs WHERE code = p_code;
  IF NOT FOUND THEN RETURN; END IF;
  CREATE TEMP TABLE IF NOT EXISTS rollup_tmp_src (state text, v text) ON COMMIT DROP;
  TRUNCATE rollup_tmp_src;
  INSERT INTO rollup_tmp_src (state, v)
  SELECT s.state, s.data ->> d.value_field
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
           WHERE x.register_key = d.source_register AND x.state <> 'voided' AND x.voided_at IS NULL AND x.data ->> d.link_field = p_host::text
           ORDER BY x.entity_id, x.is_current DESC, x.version_no DESC) s;
  SELECT count(*) INTO n FROM rollup_tmp_src s WHERE s.state = ANY (d.include_states);
  o_count := n;
  IF d.agg = 'count' THEN o_value := to_jsonb(n);
  ELSIF d.agg = 'percent_done' THEN
    SELECT CASE WHEN count(*) = 0 THEN NULL ELSE to_jsonb(round(100.0 * count(*) FILTER (WHERE state = ANY (d.include_states)) / count(*), 1)) END INTO o_value FROM rollup_tmp_src;
    SELECT count(*)::integer INTO o_count FROM rollup_tmp_src;
  ELSE
    SELECT NOT EXISTS (SELECT 1 FROM rollup_tmp_src s WHERE s.state = ANY (d.include_states) AND coalesce(s.v, '') <> '' AND s.v !~ '^-?[0-9]+(\.[0-9]+)?$') INTO num;
    IF d.agg = 'sum' THEN
      SELECT sum(s.v::numeric) INTO acc FROM rollup_tmp_src s WHERE s.state = ANY (d.include_states) AND s.v ~ '^-?[0-9]+(\.[0-9]+)?$';
      o_value := CASE WHEN n = 0 THEN NULL ELSE to_jsonb(coalesce(acc, 0)) END;
    ELSIF d.agg IN ('min', 'max') THEN
      IF num THEN
        SELECT CASE d.agg WHEN 'min' THEN min(s.v::numeric) ELSE max(s.v::numeric) END INTO acc FROM rollup_tmp_src s WHERE s.state = ANY (d.include_states) AND s.v ~ '^-?[0-9]+(\.[0-9]+)?$';
        o_value := to_jsonb(acc);
      ELSE
        SELECT CASE d.agg WHEN 'min' THEN min(s.v) ELSE max(s.v) END INTO t FROM rollup_tmp_src s WHERE s.state = ANY (d.include_states) AND coalesce(s.v, '') <> '';
        o_value := to_jsonb(t);
      END IF;
    ELSE -- latest: the value of the most recently changed matching source record
      SELECT s.data ->> d.value_field INTO t
        FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
               WHERE x.register_key = d.source_register AND x.state <> 'voided' AND x.voided_at IS NULL AND x.data ->> d.link_field = p_host::text
               ORDER BY x.entity_id, x.is_current DESC, x.version_no DESC) s
       WHERE s.state = ANY (d.include_states) AND coalesce(s.data ->> d.value_field, '') <> ''
       ORDER BY s.updated_at DESC, s.id LIMIT 1;
      o_value := to_jsonb(t);
    END IF;
  END IF;
END $$;


-- Security audit on #983: rollup_refresh is a SECURITY DEFINER writer granted to the application role with no caller or job check: SQL running as
-- the application role (an injection, a bug) could drain and rewrite every stored roll-up value at will. The refresh is reached only from the
-- notification_policy job tick (jobs.service.ts, which runs under the runner's signed 'notification_policy' job context); the application role
-- cannot mint that context itself. REVOKE EXECUTE is not possible: the tick runs as the application role.
-- Drain the queue (p_hosts NULL = every host). Returns how many values were written.
-- The drain itself, called by the gated door and by rollup_values_for (the read path recomputes what is queued). No grant to pmis_app:
-- the two callers reach it as the definer owner.
CREATE OR REPLACE FUNCTION rollup_refresh_worker(p_hosts uuid[], p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: internal drain. No EXECUTE for the application role; reached only from rollup_refresh (signed 'notification_policy' job context) and rollup_values_for (signed-in actor or job).
DECLARE e record; r record; n integer := 0;
BEGIN
  FOR e IN SELECT q.def_code, q.host_entity FROM public.rollup_events q
            WHERE p_hosts IS NULL OR q.host_entity = ANY (p_hosts)
            ORDER BY q.queued_at LIMIT greatest(coalesce(p_limit, 500), 1) FOR UPDATE SKIP LOCKED LOOP
    SELECT * INTO r FROM public.rollup_compute(e.def_code, e.host_entity);
    IF r.o_value IS NULL AND coalesce(r.o_count, 0) = 0 THEN
      DELETE FROM public.rollup_values WHERE def_code = e.def_code AND host_entity = e.host_entity;
    ELSE
      INSERT INTO public.rollup_values (def_code, host_entity, value, source_count, computed_at) VALUES (e.def_code, e.host_entity, r.o_value, coalesce(r.o_count, 0), now())
      ON CONFLICT (def_code, host_entity) DO UPDATE SET value = EXCLUDED.value, source_count = EXCLUDED.source_count, computed_at = EXCLUDED.computed_at;
    END IF;
    DELETE FROM public.rollup_events WHERE def_code = e.def_code AND host_entity = e.host_entity;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION rollup_refresh(p_hosts uuid[], p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'notification_policy' THEN RAISE EXCEPTION 'not the notification_policy job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: the named signed job
  RETURN public.rollup_refresh_worker(p_hosts, p_limit);
END $$;

-- What a record shows: {record id: {code: {value, computed_at, source_count}}} for the hosts the caller may read.
-- User-path drain: the roll-up sort and the filter catalogue drain the queue before they read, so their answer is never behind a known change.
-- A signed-in person only, the row limit is capped, and the work itself stays in the worker (no app grant). The job path stays rollup_refresh.
CREATE OR REPLACE FUNCTION rollup_drain(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'rollup drain: a signed-in person is required' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person only
  RETURN public.rollup_refresh_worker(NULL, least(coalesce(p_limit, 1000), 5000));
END $$;

CREATE OR REPLACE FUNCTION rollup_values_for(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE res jsonb := '{}'::jsonb; rec record; ents uuid[]; v record; withheld boolean;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN res; END IF;
  SELECT array_agg(r.entity_id) INTO ents FROM public.register_records r WHERE r.id = ANY (p_ids) AND public.app_region_read(r.is_global, r.region_id);
  IF ents IS NULL THEN RETURN res; END IF;
  PERFORM public.rollup_refresh_worker(ents, 500);
  FOR rec IN SELECT r.id, r.entity_id, r.register_key FROM public.register_records r WHERE r.id = ANY (p_ids) AND public.app_region_read(r.is_global, r.region_id) LOOP
    FOR v IN SELECT d.code, d.name_en, d.name_ar, d.source_register, x.value, x.source_count, x.computed_at
               FROM public.rollup_defs d LEFT JOIN public.rollup_values x ON x.def_code = d.code AND x.host_entity = rec.entity_id
              WHERE d.is_active AND d.host_register = rec.register_key LOOP
      withheld := public.wf_actor_regions((SELECT module_key FROM public.register_definitions WHERE register_key = v.source_register), 'view') IS NOT NULL;
      res := jsonb_set(res, ARRAY[rec.id::text], coalesce(res -> rec.id::text, '{}'::jsonb) || jsonb_build_object(v.code,
        CASE WHEN withheld THEN jsonb_build_object('rollup', true, 'name_en', v.name_en, 'name_ar', v.name_ar, 'withheld', true)
             ELSE jsonb_build_object('rollup', true, 'name_en', v.name_en, 'name_ar', v.name_ar, 'value', v.value, 'source_count', coalesce(v.source_count, 0), 'computed_at', v.computed_at) END), true);
    END LOOP;
  END LOOP;
  RETURN res;
END $$;

-- Settings read: definitions, the registers with their fields, and the declared links that can feed a roll-up.
CREATE OR REPLACE FUNCTION rollup_defs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- strict door rule: the definitions read needs a person (the roll-up tables are revoked from pmis_app)
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'stored rollups: a signed-in person is required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', d.code, 'name_en', d.name_en, 'name_ar', d.name_ar, 'host_register', d.host_register,
        'source_register', d.source_register, 'link_field', d.link_field, 'agg', d.agg, 'value_field', d.value_field, 'include_states', d.include_states,
        'is_active', d.is_active, 'sort_order', d.sort_order, 'version', d.version,
        'value_count', (SELECT count(*) FROM public.rollup_values x WHERE x.def_code = d.code),
        'queued', (SELECT count(*) FROM public.rollup_events q WHERE q.def_code = d.code)) ORDER BY d.sort_order, d.code), '[]'::jsonb) FROM public.rollup_defs d),
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_register', k.register_key, 'link_field', k.field_code, 'host_register', k.target_register)
        ORDER BY k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k WHERE k.is_active))
  );
END $$;

CREATE OR REPLACE FUNCTION admin_save_rollup_def(p_code text, p_def jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.rollup_defs%ROWTYPE; fresh boolean; errs jsonb := '[]'::jsonb; k text; lk public.register_links%ROWTYPE; st text[]; ag text; vf text; before jsonb; after jsonb; n_en text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_code !~ '^[a-z][a-z0-9_]{1,40}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'invalid', 'Lower case letters, digits and _, 2 to 41 characters.'))); END IF;
  IF jsonb_typeof(p_def) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  SELECT * INTO cur FROM public.rollup_defs WHERE code = p_code FOR UPDATE;
  fresh := NOT FOUND;
  IF NOT fresh AND p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  FOR k IN SELECT jsonb_object_keys(p_def) LOOP
    IF NOT (k = ANY (ARRAY['name_en', 'name_ar', 'source_register', 'link_field', 'agg', 'value_field', 'include_states', 'is_active', 'sort_order'])) THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'Not a roll-up setting.');
    END IF;
  END LOOP;
  n_en := coalesce(p_def ->> 'name_en', cur.name_en);
  IF n_en IS NULL OR char_length(btrim(n_en)) NOT BETWEEN 2 AND 100 THEN errs := errs || public.reg_err_item('/name_en', 'invalid', '2 to 100 characters.'); END IF;
  ag := coalesce(p_def ->> 'agg', cur.agg);
  IF ag IS NULL OR NOT (ag = ANY (ARRAY['count', 'sum', 'min', 'max', 'latest', 'percent_done'])) THEN errs := errs || public.reg_err_item('/agg', 'invalid', 'count, sum, min, max, latest or percent_done.'); END IF;
  vf := CASE WHEN p_def ? 'value_field' THEN nullif(btrim(p_def ->> 'value_field'), '') ELSE cur.value_field END;
  IF ag IN ('count', 'percent_done') THEN vf := NULL;
  ELSIF vf IS NULL OR vf !~ '^[a-z][a-z0-9_]{0,40}$' THEN errs := errs || public.reg_err_item('/value_field', 'invalid', 'The field the function reads.'); END IF;
  IF p_def ? 'include_states' THEN
    IF jsonb_typeof(p_def -> 'include_states') <> 'array' OR jsonb_array_length(p_def -> 'include_states') = 0
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_def -> 'include_states') s WHERE s NOT IN ('entry', 'in_review', 'in_approval', 'approved')) THEN
      errs := errs || public.reg_err_item('/include_states', 'invalid', 'One or more of entry, in_review, in_approval, approved.');
      st := cur.include_states;
    ELSE SELECT array_agg(DISTINCT s) INTO st FROM jsonb_array_elements_text(p_def -> 'include_states') s; END IF;
  ELSE st := coalesce(cur.include_states, ARRAY['approved']::text[]); END IF;
  SELECT * INTO lk FROM public.register_links
   WHERE register_key = coalesce(p_def ->> 'source_register', cur.source_register) AND field_code = coalesce(p_def ->> 'link_field', cur.link_field) AND is_active;
  IF NOT FOUND THEN errs := errs || public.reg_err_item('/link_field', 'unknown_link', 'Pick a declared link of the source register.'); END IF;
  IF errs <> '[]'::jsonb THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := CASE WHEN fresh THEN NULL ELSE to_jsonb(cur) - 'updated_at' END;
  IF fresh THEN
    INSERT INTO public.rollup_defs (code, name_en, name_ar, host_register, source_register, link_field, agg, value_field, include_states, is_active, sort_order, updated_by)
    VALUES (p_code, btrim(n_en), nullif(btrim(p_def ->> 'name_ar'), ''), lk.target_register, lk.register_key, lk.field_code, ag, vf, st,
            coalesce((p_def ->> 'is_active')::boolean, true), coalesce((p_def ->> 'sort_order')::int, 0), public.app_actor());
  ELSE
    UPDATE public.rollup_defs SET name_en = btrim(n_en), name_ar = CASE WHEN p_def ? 'name_ar' THEN nullif(btrim(p_def ->> 'name_ar'), '') ELSE name_ar END,
           host_register = lk.target_register, source_register = lk.register_key, link_field = lk.field_code, agg = ag, value_field = vf, include_states = st,
           is_active = coalesce((p_def ->> 'is_active')::boolean, is_active), sort_order = coalesce((p_def ->> 'sort_order')::int, sort_order),
           version = version + 1, updated_at = now(), updated_by = public.app_actor()
     WHERE code = p_code;
  END IF;
  -- the stored values follow the new definition: every host is queued and the first part is recomputed now
  DELETE FROM public.rollup_values WHERE def_code = p_code;
  INSERT INTO public.rollup_events (def_code, host_entity)
  SELECT DISTINCT p_code, h.entity_id FROM public.register_records h WHERE h.register_key = lk.target_register ON CONFLICT DO NOTHING;
  PERFORM public.rollup_refresh_worker(NULL, 2000);
  SELECT to_jsonb(d) - 'updated_at' INTO after FROM public.rollup_defs d WHERE d.code = p_code;
  PERFORM public.log_audit_write(CASE WHEN fresh THEN 'rollup_def_create' ELSE 'rollup_def_update' END, 'rollup_def', p_code, before, after, btrim(p_reason));
  RETURN after || jsonb_build_object('value_count', (SELECT count(*) FROM public.rollup_values x WHERE x.def_code = p_code),
                                     'queued', (SELECT count(*) FROM public.rollup_events q WHERE q.def_code = p_code));
END $$;

-- Ownership and grants (0166 pattern): the app role writes nothing directly.
DO $$
DECLARE f text;
BEGIN
  ALTER TABLE rollup_defs OWNER TO pmis_definer;
  ALTER TABLE rollup_values OWNER TO pmis_definer;
  ALTER TABLE rollup_events OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['rollup_enqueue_trg()', 'rollup_compute(text,uuid)', 'rollup_refresh(uuid[],integer)', 'rollup_refresh_worker(uuid[],integer)', 'rollup_drain(integer)', 'rollup_values_for(uuid[])', 'rollup_defs_json()', 'admin_save_rollup_def(text,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  REVOKE ALL ON rollup_defs, rollup_values, rollup_events FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON rollup_defs, rollup_values, rollup_events TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.rollup_values_for(uuid[]) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.rollup_drain(integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.rollup_refresh(uuid[], integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.rollup_defs_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_save_rollup_def(text, jsonb, text, integer) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.rollup_defs, public.rollup_values, public.rollup_events TO pmis_reset_owner; END IF;
END $$;

-- Row-level security (tools/check-rls.mjs): on and forced, no select policy. The application role reads and writes nothing directly (it holds no table grant);
-- every read and write goes through the definer functions above, run as the owner pmis_definer. Only the data reset (app_is_seeding()) may write.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rollup_defs', 'rollup_values', 'rollup_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t); END IF;
  END LOOP;
END $$;

-- The data reset keeps the definitions and clears nothing it must not (same entry as link_types).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''rollup_defs''' IN def) = 0 THEN
    IF position('''link_types'', ''record_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the link_types entry was not found'; END IF;
    def := replace(def, '''link_types'', ''record_links''', '''link_types'', ''record_links'', ''rollup_defs'', ''rollup_values'', ''rollup_events''');
  END IF;
  EXECUTE def;
END $$;
