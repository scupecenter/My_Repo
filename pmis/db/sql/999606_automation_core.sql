-- 999606_automation_core (batch 1C path A: AUTO-03, AUTO-01, AUTO-07,
-- AUTO-06, AUTO-20, AUTO-21, AUTO-22, AUTO-13).
-- Mirror: db/sql/999606_automation_core.sql (byte-identical).
--
-- WHY A CLAIM TRIGGER. Migrations apply in lexicographic name order
-- (migration-reservations.md), so 999606 replays before 4297 creates
-- automation_flows / automation_flow_fires / automation_event_outbox and
-- before 99977/999998 define the final dispatch doors. Redefining those
-- doors here would be overwritten on a fresh install. Instead this
-- migration adds new objects only (nothing later redefines them):
--   * a BEFORE INSERT claim guard on automation_flow_fires -- the one row
--     every firing path claims first (automation_flow_fire, the PMO emit
--     door, the daily scan). It canonicalises the register occurrence
--     (AUTO-03: the reg_emit_change_row, site_hub_source_event_trg and
--     reg_lifecycle_event_trg spellings of one saved write claim once),
--     resolves an entity_id target to the live record id, evaluates the
--     flow conditions fail-closed with a visible skip row (AUTO-01/06/22),
--     and executes create/fill/assign/transition (and any PMO action set
--     beyond notify) through the core executor (AUTO-06/07/20) before
--     returning NULL so the legacy action loop never runs them twice.
--   * a BEFORE INSERT canonicaliser on automation_event_outbox so one
--     register write queues exactly one outbox row with record_id = the
--     version row id and entity_id beside it (AUTO-03).
--   * automation_core_bind(): installs both triggers and the extended
--     action validator once the 4297 tables exist. It runs at the end of
--     this migration (upgrade installs, where 999606 is pending last) and
--     from the API boot (AutomationFlowsService.onModuleInit) on a fresh
--     install, where 999606 replayed before the tables existed. Idempotent.
-- No stored-body patching; owners are sham_definer directly when
-- the role exists (the 9997/9998 sweeps own the rest on fresh replay).
SELECT set_config('app.region_ids', '*', true);
-- The bind door below runs as sham_definer and installs its delegate/wrapper
-- by DDL at boot (the legacy body lands after this migration in byte order);
-- CREATE on the schema is the one privilege that DDL needs.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT CREATE ON SCHEMA public TO sham_definer;
  END IF;
END $$;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.automation_flow_skips (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_id uuid NOT NULL,
  period_key text NOT NULL,
  target text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('conditions', 'conditions_error', 'action_error', 'transition_refused')),
  detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule_id, period_key, target, reason)
);
CREATE TABLE IF NOT EXISTS public.automation_core_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_id uuid NOT NULL,
  period_key text NOT NULL,
  target text NOT NULL,
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'failed')),
  actions_done integer NOT NULL DEFAULT 0,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  correlation_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule_id, period_key, target)
);
CREATE TABLE IF NOT EXISTS public.automation_chain_pack_state (
  pack_key text PRIMARY KEY,
  active boolean NOT NULL DEFAULT false,
  previous jsonb NOT NULL DEFAULT '{}'::jsonb,
  flow_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  activated_by uuid,
  activated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
DO $$
DECLARE t text; roles text;
BEGIN
  -- 999606 replays early in lexicographic order, before some roles exist:
  -- the seed policy names only roles that already exist (later sweeps add
  -- the rest); naming a missing role would fail the fresh-install gate.
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app','pmis_app','sham_migrator','pmis_migrator',
                     'sham_reset_owner','pmis_reset_owner','sham_definer',
                     'sham_identity_owner','pmis_identity_owner');
  FOREACH t IN ARRAY ARRAY['automation_flow_skips', 'automation_core_runs', 'automation_chain_pack_state'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF roles IS NOT NULL AND to_regprocedure('public.app_is_seeding()') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_seed_write') THEN
      EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------- conditions (01/22)
-- The saved-view grammar FilterCatalogService accepts ({op, items} groups,
-- {field, operator|op, value} leaves) plus subject.<field> leaves for
-- PMO/engine events. Unsupported operator = error at save, never a fire.
CREATE OR REPLACE FUNCTION public.automation_conditions_errors(p_conditions jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; item jsonb; op text; i int := 0;
BEGIN
  IF p_conditions IS NULL THEN RETURN errs; END IF;
  IF jsonb_typeof(p_conditions) <> 'object' THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'Conditions are an object.'));
  END IF;
  IF p_conditions ? 'items' THEN
    IF coalesce(p_conditions ->> 'op', '') NOT IN ('and', 'or') THEN
      errs := errs || jsonb_build_object('path', '/conditions/op', 'code', 'invalid', 'message', 'A condition group op is and or or.');
    END IF;
    IF jsonb_typeof(p_conditions -> 'items') <> 'array' OR jsonb_array_length(p_conditions -> 'items') > 20 THEN
      errs := errs || jsonb_build_object('path', '/conditions/items', 'code', 'too_many', 'message', 'At most 20 conditions per group.');
      RETURN errs;
    END IF;
    FOR item IN SELECT e FROM jsonb_array_elements(p_conditions -> 'items') e LOOP
      i := i + 1;
      errs := errs || public.automation_conditions_errors(item);
    END LOOP;
    RETURN errs;
  END IF;
  IF coalesce(p_conditions ->> 'field', '') !~ '^(subject\.[a-z][a-z0-9_]{0,60}|[fc]:[a-z][a-z0-9_]{0,60}|[a-z][a-z0-9_]{0,60})$' THEN
    errs := errs || jsonb_build_object('path', '/conditions/field', 'code', 'invalid',
      'message', 'A condition field is a register field code, f:<code> or subject.<field>.');
  END IF;
  op := coalesce(p_conditions ->> 'operator', p_conditions ->> 'op', '');
  IF op NOT IN ('is','is_not','eq','ne','in','not_in','contains','not_contains','empty','not_empty',
                'lt','lte','gt','gte','between','before','after','in_last_days','in_next_days') THEN
    errs := errs || jsonb_build_object('path', '/conditions/operator', 'code', 'invalid_operator',
      'message', op || ' is not an operator the automation evaluator supports.');
  END IF;
  IF op = 'between' AND (jsonb_typeof(p_conditions -> 'value') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_conditions -> 'value') <> 2) THEN
    errs := errs || jsonb_build_object('path', '/conditions/value', 'code', 'invalid_value', 'message', 'between takes two values [from, to].');
  END IF;
  IF op IN ('in', 'not_in') AND (jsonb_typeof(p_conditions -> 'value') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_conditions -> 'value') = 0) THEN
    errs := errs || jsonb_build_object('path', '/conditions/value', 'code', 'invalid_value', 'message', 'in takes at least one value.');
  END IF;
  RETURN errs;
END $$;

-- One field of the source record (or the event subject) as text.
CREATE OR REPLACE FUNCTION public.automation_condition_value(p_record uuid, p_subject jsonb, p_field text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; code text;
BEGIN
  IF p_field LIKE 'subject.%' THEN
    RETURN nullif(p_subject ->> substr(p_field, 9), '');
  END IF;
  IF p_record IS NULL OR to_regclass('public.register_records') IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  IF NOT FOUND THEN RETURN NULL; END IF;
  code := CASE WHEN p_field ~ '^[fc]:' THEN substr(p_field, 3) ELSE p_field END;
  RETURN CASE code
    WHEN 'state' THEN rec.state
    WHEN 'record_type' THEN rec.record_type
    WHEN 'register_key' THEN rec.register_key
    WHEN 'entity_id' THEN rec.entity_id::text
    WHEN 'record_id' THEN rec.id::text
    WHEN 'site_id' THEN rec.site_id::text
    WHEN 'region_id' THEN rec.region_id::text
    WHEN 'version_no' THEN rec.version_no::text
    ELSE nullif(rec.data ->> code, '')
  END;
END $$;

-- Fail-closed evaluation: unsupported operator, missing subject field or an
-- unparsable value answers false (the caller logs the skip), never a fire.
CREATE OR REPLACE FUNCTION public.automation_conditions_match(p_conditions jsonb, p_record uuid, p_subject jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE item jsonb; op text; val text; want text; n numeric; lo numeric; hi numeric; d date; dw date;
BEGIN
  IF p_conditions IS NULL THEN RETURN true; END IF;
  IF jsonb_array_length(public.automation_conditions_errors(p_conditions)) > 0 THEN RETURN false; END IF;
  IF p_conditions ? 'items' THEN
    IF p_conditions ->> 'op' = 'or' THEN
      FOR item IN SELECT e FROM jsonb_array_elements(p_conditions -> 'items') e LOOP
        IF public.automation_conditions_match(item, p_record, p_subject) THEN RETURN true; END IF;
      END LOOP;
      RETURN jsonb_array_length(p_conditions -> 'items') = 0;
    END IF;
    FOR item IN SELECT e FROM jsonb_array_elements(p_conditions -> 'items') e LOOP
      IF NOT public.automation_conditions_match(item, p_record, p_subject) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  END IF;
  op := coalesce(p_conditions ->> 'operator', p_conditions ->> 'op');
  val := public.automation_condition_value(p_record, coalesce(p_subject, '{}'::jsonb), p_conditions ->> 'field');
  want := p_conditions ->> 'value';
  IF op = 'empty' THEN RETURN val IS NULL; END IF;
  IF op = 'not_empty' THEN RETURN val IS NOT NULL; END IF;
  IF op IN ('is', 'eq') THEN RETURN val IS NOT NULL AND val = want; END IF;
  IF op IN ('is_not', 'ne') THEN RETURN val IS DISTINCT FROM want; END IF;
  IF op = 'in' THEN
    RETURN val IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_conditions -> 'value') e WHERE e = val);
  END IF;
  IF op = 'not_in' THEN
    RETURN NOT (val IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_conditions -> 'value') e WHERE e = val));
  END IF;
  IF op = 'contains' THEN RETURN val IS NOT NULL AND val ILIKE '%' || want || '%'; END IF;
  IF op = 'not_contains' THEN RETURN val IS NULL OR val NOT ILIKE '%' || want || '%'; END IF;
  IF op IN ('lt', 'lte', 'gt', 'gte', 'between') THEN
    BEGIN n := val::numeric; EXCEPTION WHEN OTHERS THEN n := NULL; END;
    IF op = 'between' THEN
      BEGIN lo := (p_conditions -> 'value' ->> 0)::numeric; hi := (p_conditions -> 'value' ->> 1)::numeric;
      EXCEPTION WHEN OTHERS THEN lo := NULL; hi := NULL; END;
      IF n IS NOT NULL AND lo IS NOT NULL AND hi IS NOT NULL THEN RETURN n >= lo AND n <= hi; END IF;
      BEGIN d := val::date; RETURN d BETWEEN (p_conditions -> 'value' ->> 0)::date AND (p_conditions -> 'value' ->> 1)::date;
      EXCEPTION WHEN OTHERS THEN RETURN false; END;
    END IF;
    BEGIN lo := want::numeric; EXCEPTION WHEN OTHERS THEN lo := NULL; END;
    IF n IS NULL OR lo IS NULL THEN RETURN false; END IF;
    RETURN CASE op WHEN 'lt' THEN n < lo WHEN 'lte' THEN n <= lo WHEN 'gt' THEN n > lo ELSE n >= lo END;
  END IF;
  IF op IN ('before', 'after') THEN
    BEGIN d := val::date; dw := want::date; EXCEPTION WHEN OTHERS THEN RETURN false; END;
    RETURN CASE WHEN op = 'before' THEN d < dw ELSE d > dw END;
  END IF;
  IF op IN ('in_last_days', 'in_next_days') THEN
    BEGIN d := val::date; lo := want::numeric; EXCEPTION WHEN OTHERS THEN RETURN false; END;
    IF lo IS NULL OR lo < 0 OR lo > 3650 THEN RETURN false; END IF;
    RETURN CASE WHEN op = 'in_last_days'
      THEN d BETWEEN CURRENT_DATE - lo::int AND CURRENT_DATE
      ELSE d BETWEEN CURRENT_DATE AND CURRENT_DATE + lo::int END;
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_conditions_match(p_flow uuid, p_record uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cond jsonb;
BEGIN
  IF to_regclass('public.automation_flows') IS NULL THEN RETURN false; END IF;
  SELECT conditions INTO cond FROM public.automation_flows WHERE id = p_flow;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.automation_conditions_match(cond, p_record, '{}'::jsonb);
END $$;

-- ---------------------------------------------------------- templates (07)
-- {{source.<field>}}, {{source.entity_id}}, {{subject.<field>}}, {{today}},
-- {{today+N}} / {{today-N}}. A whole-string template keeps the JSON type.
CREATE OR REPLACE FUNCTION public.automation_template_resolve(p_value jsonb, p_record uuid, p_subject jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s text; m record; whole text[]; rec public.register_records%ROWTYPE; out_text text;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'string' THEN RETURN p_value; END IF;
  s := p_value #>> '{}';
  whole := regexp_match(btrim(s), '^\{\{(source|subject)\.([a-z][a-z0-9_]*)\}\}$');
  IF whole IS NOT NULL THEN
    IF whole[1] = 'subject' THEN RETURN coalesce(p_subject -> whole[2], 'null'::jsonb); END IF;
    IF p_record IS NOT NULL AND to_regclass('public.register_records') IS NOT NULL THEN
      SELECT * INTO rec FROM public.register_records WHERE id = p_record;
      IF FOUND THEN
        RETURN CASE whole[2]
          WHEN 'entity_id' THEN to_jsonb(rec.entity_id::text)
          WHEN 'record_id' THEN to_jsonb(rec.id::text)
          WHEN 'state' THEN to_jsonb(rec.state)
          WHEN 'register_key' THEN to_jsonb(rec.register_key)
          WHEN 'site_id' THEN to_jsonb(rec.site_id::text)
          WHEN 'region_id' THEN to_jsonb(rec.region_id)
          ELSE coalesce(rec.data -> whole[2], 'null'::jsonb)
        END;
      END IF;
    END IF;
    RETURN 'null'::jsonb;
  END IF;
  out_text := s;
  out_text := regexp_replace(out_text, '\{\{today\+(\d{1,4})\}\}',
    to_char(CURRENT_DATE + (regexp_match(out_text, '\{\{today\+(\d{1,4})\}\}'))[1]::int, 'YYYY-MM-DD'), 'g');
  out_text := regexp_replace(out_text, '\{\{today-(\d{1,4})\}\}',
    to_char(CURRENT_DATE - (regexp_match(out_text, '\{\{today-(\d{1,4})\}\}'))[1]::int, 'YYYY-MM-DD'), 'g');
  out_text := replace(out_text, '{{today}}', to_char(CURRENT_DATE, 'YYYY-MM-DD'));
  FOR m IN SELECT (regexp_matches(out_text, '\{\{(source|subject)\.([a-z][a-z0-9_]*)\}\}', 'g')) AS a LOOP
    out_text := replace(out_text, '{{' || m.a[1] || '.' || m.a[2] || '}}',
      coalesce(public.automation_condition_value(p_record, coalesce(p_subject, '{}'::jsonb),
        CASE WHEN m.a[1] = 'subject' THEN 'subject.' || m.a[2] ELSE m.a[2] END), ''));
  END LOOP;
  RETURN to_jsonb(out_text);
END $$;

-- ------------------------------------------------------------- assign (07)
-- user_id, role, group, site_team or field:<code>, resolved in the record
-- region. site_team = the entry holders of the record register/region.
CREATE OR REPLACE FUNCTION public.automation_assign_resolve(p_action jsonb, p_record uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; who uuid;
BEGIN
  IF to_regclass('public.register_records') IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  IF (p_action ->> 'user_id') IS NOT NULL THEN
    SELECT u.id INTO who FROM public.users u
     WHERE u.id::text = p_action ->> 'user_id' AND u.status = 'active' AND u.deleted_at IS NULL;
    RETURN who;
  END IF;
  IF (p_action ->> 'role') IS NOT NULL THEN
    SELECT a.user_id INTO who FROM public.user_role_assignments a
      JOIN public.roles ro ON ro.id = a.role_id AND ro.code = p_action ->> 'role' AND ro.is_active
      JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL
     WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
       AND (rec.region_id IS NULL OR a.all_regions OR EXISTS (
         SELECT 1 FROM public.user_role_assignment_regions y
          WHERE y.assignment_id = a.id AND y.region_id = rec.region_id))
     ORDER BY a.user_id LIMIT 1;
    RETURN who;
  END IF;
  IF (p_action ->> 'group') IS NOT NULL OR (p_action ->> 'group_id') IS NOT NULL THEN
    SELECT gm.user_id INTO who FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id AND g.is_active
        AND (g.id::text = p_action ->> 'group_id' OR g.name = p_action ->> 'group')
      JOIN public.users u ON u.id = gm.user_id AND u.status = 'active' AND u.deleted_at IS NULL
     WHERE rec.region_id IS NULL OR public.wf_user_in_scope(gm.user_id, rec.region_id)
     ORDER BY gm.user_id LIMIT 1;
    RETURN who;
  END IF;
  IF coalesce((p_action ->> 'site_team')::boolean, false) AND rec.register_key IS NOT NULL THEN
    SELECT e.user_id INTO who FROM public.reg_entry_holders(rec.register_key, rec.region_id) e
      JOIN public.users u ON u.id = e.user_id AND u.status = 'active' AND u.deleted_at IS NULL
     ORDER BY e.user_id LIMIT 1;
    RETURN who;
  END IF;
  IF (p_action ->> 'field') LIKE 'field:%' THEN
    SELECT u.id INTO who FROM public.users u
     WHERE u.id::text = rec.data ->> substr(p_action ->> 'field', 7)
       AND u.status = 'active' AND u.deleted_at IS NULL;
    RETURN who;
  END IF;
  RETURN NULL;
END $$;

-- ---------------------------------------------------- core executor (06/07/20)
-- Executes one action set the legacy loop cannot: templated/linked create,
-- templated fill, role/group/site_team/field assign, transition through
-- the register submit/return door (never approved), plus notify/escalate/
-- email/webhook/comment/link_proposal beside them so a mixed rule runs
-- exactly once. Returns the number of actions that did something.
CREATE OR REPLACE FUNCTION public.automation_core_execute(
  p_rule uuid, p_period text, p_target text, p_record uuid, p_subject jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record; rec public.register_records%ROWTYPE; a jsonb; total int := 0; n int; new_id uuid;
  fields jsonb; k text; v jsonb; who uuid; to_st text; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  region int; lbl text; mod text; reg text; u record; d record; did uuid; lt record; pend record; h record;
BEGIN
  SELECT * INTO r FROM public.automation_flows WHERE id = p_rule AND enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  region := coalesce(rec.region_id, nullif(subj ->> 'region_id', '')::int);
  lbl := coalesce(subj ->> 'label', p_target);
  mod := coalesce(subj ->> 'module_key', 'sites');
  reg := coalesce(rec.register_key, subj ->> 'register_key', '');
  IF rec.id IS NOT NULL THEN
    lbl := coalesce(public.reg_label(rec.id), lbl);
    SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd
     WHERE dd.register_key = rec.register_key;
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(r.actions) e LOOP
    n := 0; new_id := NULL;
    IF a ->> 'type' IN ('notify', 'escalate') THEN
      IF a ->> 'type' = 'notify'
         OR to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
         OR public.automation_orchestration_enabled('escalate') THEN
        n := public.automation_flow_notify(p_rule, p_period, p_target, region,
          jsonb_build_object('en', replace(coalesce(a ->> 'title_en', ''), '{{record}}', lbl),
                             'ar', replace(coalesce(a ->> 'title_ar', ''), '{{record}}', lbl)),
          jsonb_build_object('en', replace(coalesce(a ->> 'body_en', ''), '{{record}}', lbl),
                             'ar', replace(coalesce(a ->> 'body_ar', ''), '{{record}}', lbl)),
          coalesce(a ->> 'link', CASE WHEN rec.register_key IS NOT NULL
            THEN '/registers/' || rec.register_key ELSE '/admin/settings/alerts/automation-flows' END),
          coalesce(mod, 'sites'), a -> 'audience', rec.ball_in_court_user_id, subj, rec.register_key);
      END IF;
    ELSIF a ->> 'type' = 'email' THEN
      IF to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
         OR public.automation_orchestration_enabled('email') THEN
        FOR u IN SELECT * FROM public.automation_flow_recipients(
            a -> 'audience', region, rec.ball_in_court_user_id, subj, rec.register_key) LOOP
          PERFORM public.mail_send_to_user('automation_flow.action', u.user_id,
            '[PMIS] ' || regexp_replace(left(CASE WHEN u.locale = 'ar' THEN a ->> 'title_ar' ELSE a ->> 'title_en' END, 180), '[\r\n]+', ' ', 'g'),
            (CASE WHEN u.locale = 'ar' THEN a ->> 'body_ar' ELSE a ->> 'body_en' END)
              || E'\n\nAutomation rule ' || r.code || '.',
            'automationflow:' || p_rule::text || ':' || p_period || ':' || p_target || ':' || u.user_id::text, false);
          n := n + 1;
        END LOOP;
      END IF;
    ELSIF a ->> 'type' IN ('assign', 'transition', 'fill', 'create', 'comment', 'webhook')
          AND to_regprocedure('public.automation_orchestration_enabled(text)') IS NOT NULL
          AND NOT public.automation_orchestration_enabled(a ->> 'type') THEN
      n := 0; -- orchestration switch OFF: the action is skipped, as in the legacy loop
    ELSIF a ->> 'type' = 'assign' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
      who := public.automation_assign_resolve(a, rec.id);
      IF who IS NOT NULL THEN
        UPDATE public.register_records SET ball_in_court_user_id = who, updated_at = now()
         WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
      END IF;
    ELSIF a ->> 'type' = 'transition' AND rec.id IS NOT NULL THEN
      -- AUTO-20: through the submit/return door, never a direct state write,
      -- never approved. A refusal is logged, not swallowed.
      to_st := CASE WHEN a ->> 'to_state' = 'review' THEN 'in_review' ELSE a ->> 'to_state' END;
      IF to_st NOT IN ('entry', 'in_review') THEN
        RAISE EXCEPTION 'automation transition to % is refused (never approved)', coalesce(to_st, '(null)');
      END IF;
      BEGIN
        IF to_st = 'in_review' AND rec.state = 'entry' THEN
          PERFORM public.reg_transition_record(rec.id, rec.version, 'submit', 'automation rule ' || r.code, true);
          n := 1;
        ELSIF to_st = 'entry' AND rec.state = 'in_review' THEN
          PERFORM public.reg_transition_record(rec.id, rec.version, 'reject', 'automation rule ' || r.code, true);
          n := 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
        VALUES (p_rule, p_period, p_target, 'transition_refused', left(SQLERRM, 500))
        ON CONFLICT (rule_id, period_key, target, reason) DO UPDATE SET detail = EXCLUDED.detail;
        n := 0;
      END;
    ELSIF a ->> 'type' = 'fill' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
      v := public.automation_template_resolve(a -> 'value', rec.id, subj);
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(a ->> 'field', v),
             version = version + 1, updated_at = now()
       WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL
         AND EXISTS (SELECT 1 FROM public.register_fields f
                      WHERE f.register_key = rec.register_key AND f.code = a ->> 'field'
                        AND f.is_active AND NOT f.derived);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSIF a ->> 'type' = 'create' THEN
      -- AUTO-07: templated fields, declared link back to the source entity,
      -- idempotent per (flow, source entity, link field), owner = the entry
      -- holder of the target register/region, provenance in custom.
      fields := '{}'::jsonb;
      FOR k, v IN SELECT key, value FROM jsonb_each(coalesce(a -> 'fields', '{}'::jsonb)) LOOP
        fields := fields || jsonb_build_object(k, public.automation_template_resolve(v, rec.id, subj));
      END LOOP;
      IF (a ->> 'link_field') IS NOT NULL THEN
        IF rec.id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.register_links l
             WHERE l.register_key = a ->> 'register_key' AND l.field_code = a ->> 'link_field'
               AND l.target_register = rec.register_key) THEN
          RAISE EXCEPTION 'create link_field % is not a declared link from % to the source register %',
            a ->> 'link_field', a ->> 'register_key', coalesce(rec.register_key, '(none)');
        END IF;
        fields := fields || jsonb_build_object(a ->> 'link_field', rec.entity_id::text);
        IF EXISTS (SELECT 1 FROM public.register_records x
                    WHERE x.register_key = a ->> 'register_key' AND x.is_current
                      AND x.state <> 'voided' AND x.voided_at IS NULL
                      AND x.data ->> (a ->> 'link_field') = rec.entity_id::text
                      AND x.custom -> 'automation' ->> 'flow_id' = p_rule::text) THEN
          n := 0; -- idempotent: this flow already created the linked record
        ELSE
          n := -1;
        END IF;
      ELSE
        n := -1;
      END IF;
      IF n = -1 THEN
        IF NOT EXISTS (SELECT 1 FROM public.register_definitions dd
                        WHERE dd.register_key = a ->> 'register_key' AND dd.is_active) THEN
          RAISE EXCEPTION 'create register % is not an active register', a ->> 'register_key';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(fields) kk
                    WHERE NOT EXISTS (SELECT 1 FROM public.register_fields f
                                       WHERE f.register_key = a ->> 'register_key' AND f.code = kk
                                         AND f.is_active AND NOT f.derived)) THEN
          RAISE EXCEPTION 'create fields name a field % does not declare', a ->> 'register_key';
        END IF;
        SELECT e.user_id INTO who FROM public.reg_entry_holders(a ->> 'register_key', region) e
          JOIN public.users ux ON ux.id = e.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL
         ORDER BY e.user_id LIMIT 1;
        INSERT INTO public.register_records
          (entity_id, register_key, record_type, site_id, region_id, is_global, is_current,
           state, created_by, ball_in_court_user_id, data, custom, source)
        VALUES (gen_random_uuid(), a ->> 'register_key', nullif(a ->> 'record_type', ''),
                rec.site_id, coalesce(rec.region_id, region), rec.site_id IS NULL, true,
                'entry', r.created_by, who, fields,
                jsonb_build_object('automation', jsonb_build_object(
                  'flow_id', p_rule::text, 'event_seq', p_period,
                  'source_entity_id', rec.entity_id::text)),
                'automation')
        RETURNING id INTO new_id;
        n := 1;
      END IF;
    ELSIF a ->> 'type' = 'comment' AND rec.id IS NOT NULL AND rec.region_id IS NOT NULL THEN
      INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
      VALUES (rec.region_id, 'register_record', rec.entity_id, r.created_by, btrim(a ->> 'text'))
      RETURNING id INTO new_id;
      n := 1;
    ELSIF a ->> 'type' = 'webhook' AND public.outbound_enabled_now() THEN
      FOR d IN SELECT * FROM public.outbound_destinations
                WHERE active AND archived_at IS NULL AND 'automation_flow' = ANY (events) LOOP
        INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
        VALUES (d.id, 'automation_flow', gen_random_uuid(),
          jsonb_build_object('event', 'automation_flow', 'rule_code', r.code, 'trigger', r.trigger,
                             'period', p_period, 'target', p_target, 'subject', subj, 'at', clock_timestamp()))
        RETURNING id INTO did;
        IF d.kind = 'email' THEN
          PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left('automation_flow: ' || r.code, 200),
            coalesce(lbl, r.code), 'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
          UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
        END IF;
        n := n + 1;
      END LOOP;
    ELSIF a ->> 'type' = 'link_proposal' AND rec.id IS NOT NULL THEN
      SELECT * INTO lt FROM public.link_triggers x WHERE x.id = (a ->> 'link_trigger_id')::uuid AND x.enabled;
      IF FOUND THEN
        SELECT * INTO pend FROM public.link_trigger_pending(lt.id) WHERE source_record = rec.id LIMIT 1;
        IF FOUND THEN
          INSERT INTO public.link_trigger_proposals
            (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
          VALUES (lt.id, pend.source_record, pend.target_entity, pend.target_record, pend.target_register,
                  lt.target_field, pend.before_value, pend.after_value)
          ON CONFLICT (trigger_id, source_record) DO NOTHING;
          IF FOUND THEN n := 1; END IF;
        END IF;
      END IF;
    END IF;
    -- pm_draft stays with the daily scan (automation_flow_pm_draft), as in
    -- the legacy fire loop, which never executed it on an event.
    IF n > 0 THEN
      total := total + n;
      IF to_regprocedure('public.log_audit_write(text,text,text,jsonb,jsonb,text)') IS NOT NULL THEN
        PERFORM public.log_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
          jsonb_build_object('type', a ->> 'type', 'period', p_period, 'target', p_target,
                             'created_record_id', new_id, 'core', true),
          left('automatic, rule ' || r.code, 2000));
      END IF;
      IF rec.id IS NOT NULL THEN SELECT * INTO rec FROM public.register_records WHERE id = rec.id; END IF;
    END IF;
  END LOOP;
  RETURN total;
END $$;

-- ------------------------------------------------------- claim guard (03/01/06)
-- BEFORE INSERT on automation_flow_fires: canonicalise, resolve, evaluate
-- conditions fail-closed, core-execute what the legacy loop cannot, and
-- claim exactly once in automation_core_runs when it does.
CREATE OR REPLACE FUNCTION public.automation_core_claim_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record; rec public.register_records%ROWTYPE; subj jsonb := '{}'::jsonb; ev text; needs_core boolean;
  done_n int; err_text text; corr text;
BEGIN
  SELECT * INTO r FROM public.automation_flows WHERE id = NEW.rule_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- Resolve the target: a record id, else the live version of an entity_id
  -- (the reg_emit_change_row spelling), else not a record at all (weekly
  -- region, 'schedule', PMO decision id: rec stays a NULL rowtype, so
  -- rec.id reads NULL instead of raising 'record "rec" is not assigned').
  IF NEW.target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO rec FROM public.register_records WHERE id = NEW.target::uuid;
    IF NOT FOUND THEN
      SELECT * INTO rec FROM public.register_records
       WHERE entity_id = NEW.target::uuid AND is_current
       ORDER BY version_no DESC LIMIT 1;
    END IF;
  END IF;
  IF rec.id IS NOT NULL THEN
    NEW.target := rec.id::text;
    -- One saved write, one claim: lifecycle words keep their event, every
    -- created/updated spelling collapses to the write itself.
    ev := CASE
      WHEN NEW.period_key ~ ':field_changed:([a-z][a-z0-9_]{0,60})(:|$)' THEN
        'field_changed:' || (regexp_match(NEW.period_key, ':field_changed:([a-z][a-z0-9_]{0,60})(:|$)'))[1]
      WHEN NEW.period_key ~ ':(approved|voided|submitted|rejected|triaged|closed|status_changed)(:|$)' THEN
        (regexp_match(NEW.period_key, ':(approved|voided|submitted|rejected|triaged|closed|status_changed)(:|$)'))[1]
      ELSE NULL END;
    IF NEW.period_key LIKE 'event:register:%' THEN
      NEW.period_key := 'event:register:' || rec.entity_id::text || ':v' || rec.version_no
        || ':' || rec.version || coalesce(':' || ev, '');
    END IF;
  END IF;
  -- The event subject, when the outbox carried it (subject.* conditions,
  -- explicit audiences, {{subject.*}} templates). Loaded for every target,
  -- not only register records: a PMO decision/demand target is not a record.
  IF NEW.period_key LIKE 'event:%' THEN
    SELECT o.subject INTO subj FROM public.automation_event_outbox o
     WHERE o.dedupe_key = substr(NEW.period_key, 7)
        OR o.subject ->> 'occurrence_key' = substr(NEW.period_key, 7)
     ORDER BY o.created_at DESC LIMIT 1;
    subj := coalesce(subj, '{}'::jsonb);
  END IF;
  -- AUTO-01/06/22: conditions on every firing path, fail-closed, visible.
  IF r.conditions IS NOT NULL THEN
    BEGIN
      IF NOT public.automation_conditions_match(r.conditions, rec.id, subj) THEN
        INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
        VALUES (NEW.rule_id, NEW.period_key, NEW.target, 'conditions',
                'skipped_conditions: the record/subject does not match the flow conditions')
        ON CONFLICT (rule_id, period_key, target, reason) DO NOTHING;
        RETURN NULL;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
      VALUES (NEW.rule_id, NEW.period_key, NEW.target, 'conditions_error', left(SQLERRM, 500))
      ON CONFLICT (rule_id, period_key, target, reason) DO UPDATE SET detail = EXCLUDED.detail;
      RETURN NULL;
    END;
  END IF;
  needs_core := EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.actions) a
     WHERE a ->> 'type' IN ('create', 'fill', 'assign', 'transition')
        OR (r.trigger ->> 'kind' = 'pmo_event' AND a ->> 'type' <> 'notify'));
  IF NOT needs_core THEN RETURN NEW; END IF;
  corr := NEW.rule_id::text || ':' || NEW.period_key || ':' || NEW.target;
  INSERT INTO public.automation_core_runs (rule_id, period_key, target, correlation_id)
  VALUES (NEW.rule_id, NEW.period_key, NEW.target, corr)
  ON CONFLICT (rule_id, period_key, target) DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF; -- already executed for this occurrence
  BEGIN
    done_n := public.automation_core_execute(NEW.rule_id, NEW.period_key, NEW.target, rec.id, subj);
    UPDATE public.automation_core_runs SET status = 'done', actions_done = done_n
     WHERE rule_id = NEW.rule_id AND period_key = NEW.period_key AND target = NEW.target;
  EXCEPTION WHEN OTHERS THEN
    err_text := left(SQLERRM, 500);
    DELETE FROM public.automation_core_runs
     WHERE rule_id = NEW.rule_id AND period_key = NEW.period_key AND target = NEW.target;
    INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
    VALUES (NEW.rule_id, NEW.period_key, NEW.target, 'action_error', err_text)
    ON CONFLICT (rule_id, period_key, target, reason) DO UPDATE SET detail = EXCLUDED.detail;
    -- AUTO-06: a forced failure leaves a visible pending outbox row under
    -- the same occurrence; the drain retry re-fires and the core claim is
    -- free again because the failed claim above was released.
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, last_error, available_at)
    VALUES (CASE WHEN r.trigger ->> 'kind' = 'pmo_event' THEN 'pmo' ELSE 'register' END,
            coalesce(r.trigger ->> 'event', 'updated'),
            subj || jsonb_build_object('record_id', rec.id::text, 'entity_id', rec.entity_id::text,
              'register_key', rec.register_key, 'occurrence_key', substr(NEW.period_key, 7),
              'automation_error', err_text),
            public.automation_event_subject_key(subj, substr(NEW.period_key, 7)),
            substr(NEW.period_key, 7), 'pending', err_text, now())
    ON CONFLICT (dedupe_key) DO UPDATE
      SET status = 'pending', last_error = EXCLUDED.last_error, available_at = now();
  END;
  RETURN NULL;
END $$;

-- --------------------------------------------------- outbox canonicaliser (03)
CREATE OR REPLACE FUNCTION public.automation_outbox_canonical_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; ev text; alias_key text; existing_key text;
BEGIN
  -- One occurrence, one gate, across source words: a register spelling
  -- queued first was canonicalised below and its original identity kept
  -- as occurrence_alias, so the same occurrence emitted later under
  -- another source (occurrence_key = the original dedupe) resolves to
  -- the canonical row and conflicts as a duplicate instead of queueing
  -- a second row for the same saved write.
  SELECT o.dedupe_key INTO existing_key FROM public.automation_event_outbox o
   WHERE o.subject ->> 'occurrence_alias' = NEW.dedupe_key
   ORDER BY o.created_at LIMIT 1;
  IF existing_key IS NOT NULL THEN
    NEW.dedupe_key := existing_key;
    RETURN NEW;
  END IF;
  IF NEW.source <> 'register' THEN RETURN NEW; END IF;
  IF (NEW.subject ->> 'record_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO rec FROM public.register_records WHERE id = (NEW.subject ->> 'record_id')::uuid;
    IF NOT FOUND THEN
      SELECT * INTO rec FROM public.register_records
       WHERE entity_id = (NEW.subject ->> 'record_id')::uuid AND is_current
       ORDER BY version_no DESC LIMIT 1;
    END IF;
  END IF;
  IF rec.id IS NULL THEN RETURN NEW; END IF;
  ev := CASE WHEN NEW.event = 'field_changed'
               AND coalesce(NEW.subject ->> 'field', '') ~ '^[a-z][a-z0-9_]{0,60}$'
             THEN ':field_changed:' || (NEW.subject ->> 'field')
             WHEN NEW.event IN ('approved','voided','submitted','rejected','triaged','closed','status_changed')
             THEN ':' || NEW.event ELSE '' END;
  alias_key := NEW.dedupe_key;
  NEW.dedupe_key := 'register:' || rec.entity_id::text || ':v' || rec.version_no || ':' || rec.version || ev;
  NEW.subject := NEW.subject || jsonb_build_object(
    'record_id', rec.id::text, 'entity_id', rec.entity_id::text,
    'register_key', rec.register_key, 'version_no', rec.version_no, 'version', rec.version,
    'occurrence_key', NEW.dedupe_key, 'occurrence_alias', alias_key);
  RETURN NEW;
END $$;

-- Extended action validator (07): the 99977 closed checks plus assign
-- role/group/site_team/field and create link_field. Installed over
-- automation_flow_action_errs by automation_core_bind().
CREATE OR REPLACE FUNCTION automation_core_action_errs(p_actions jsonb, p_trigger jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; a jsonb; i int := 0; keys text[]; t text; au jsonb; sched jsonb;
BEGIN
  IF p_actions IS NULL OR jsonb_typeof(p_actions) <> 'array' OR jsonb_array_length(p_actions) NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'actions is 1 to 10 actions.'));
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(p_actions) e LOOP
    i := i + 1;
    IF jsonb_typeof(a) <> 'object' THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'invalid', 'message', 'An action is an object.'); CONTINUE; END IF;
    t := a ->> 'type';
    IF t IN ('notify', 'escalate', 'email') THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'audience', 'title_en', 'title_ar', 'body_en', 'body_ar', 'link']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'notify, escalate and email take type, audience, title_en, title_ar, body_en, body_ar and link.'); END IF;
      au := a -> 'audience';
      IF au IS NULL OR jsonb_typeof(au) <> 'object' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'invalid', 'message', 'audience is an object.');
      ELSIF au ->> 'type' = 'system_admin' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'system_admin takes no other key.'); END IF;
      ELSIF au ->> 'type' = 'module' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type', 'module']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'module takes type and module.'); END IF;
        IF coalesce(au ->> 'module', '') !~ '^[a-z0-9_]{1,60}$' THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/module', 'code', 'invalid', 'message', 'A module key.'); END IF;
      ELSIF au ->> 'type' = 'group' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type', 'group_id']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'group takes type and group_id.'); END IF;
        IF coalesce(au ->> 'group_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id::text = au ->> 'group_id' AND g.is_active) THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/group_id', 'code', 'invalid', 'message', 'An active group.');
        END IF;
      ELSIF au ->> 'type' = 'role' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type', 'role']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'role takes type and role.'); END IF;
        IF NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.code = au ->> 'role' AND r.is_active) THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/role', 'code', 'invalid', 'message', 'An active role code.');
        END IF;
      ELSIF au ->> 'type' = 'entry_holders' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'entry_holders takes no other key.'); END IF;
        IF p_trigger ->> 'kind' IN ('weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed') THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'This trigger has no record, so no entry holders.');
        END IF;
      ELSIF au ->> 'type' = 'ball_holder' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'ball_holder takes no other key.'); END IF;
        IF p_trigger ->> 'kind' IN ('weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed') THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'This trigger has no record, so no ball holder.');
        END IF;
      ELSIF au ->> 'type' = 'explicit' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'explicit takes no other key.'); END IF;
        IF p_trigger ->> 'kind' NOT IN ('pmo_event', 'engine_event', 'record_event', 'settings_changed') THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'An explicit audience needs an event trigger (the subject carries recipient_ids).');
        END IF;
      ELSE
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'audience is system_admin, module, group, role, ball_holder, entry_holders or explicit.');
      END IF;
      IF length(btrim(coalesce(a ->> 'title_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/title_en', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
      IF length(btrim(coalesce(a ->> 'title_ar', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/title_ar', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
      IF length(btrim(coalesce(a ->> 'body_en', ''))) NOT BETWEEN 1 AND 2000 THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/body_en', 'code', 'invalid', 'message', '1 to 2000 chars.'); END IF;
      IF length(btrim(coalesce(a ->> 'body_ar', ''))) NOT BETWEEN 1 AND 2000 THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/body_ar', 'code', 'invalid', 'message', '1 to 2000 chars.'); END IF;
      IF (a ? 'link') AND a ->> 'link' IS NOT NULL AND coalesce(a ->> 'link', '') !~ '^/[a-zA-Z0-9?=&_-][a-zA-Z0-9/?=&_-]{0,199}$' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/link', 'code', 'invalid', 'message', 'An in-app path (one leading slash, not //host).');
      END IF;
    ELSIF t = 'link_proposal' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'link_trigger_id']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'link_proposal takes type and link_trigger_id.'); END IF;
      IF p_trigger ->> 'kind' IN ('weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'This trigger has no record to propose from.');
      ELSIF coalesce(a ->> 'link_trigger_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.link_triggers x WHERE x.id::text = a ->> 'link_trigger_id') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/link_trigger_id', 'code', 'invalid', 'message', 'A link trigger.');
      END IF;
    ELSIF t = 'pm_draft' THEN
      IF p_trigger ->> 'kind' = 'pmo_event' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'A PMO event rule does not draft PM work.');
      END IF;
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'schedule_id']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'pm_draft takes type and schedule_id.'); END IF;
      SELECT s.value -> 'schedules' INTO sched FROM public.settings s WHERE s.key = 'pm.schedules';
      IF sched IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(sched, '[]'::jsonb)) e WHERE e ->> 'id' = a ->> 'schedule_id') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/schedule_id', 'code', 'invalid', 'message', 'A PM schedule.');
      END IF;
    ELSIF t = 'assign' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'user_id', 'role', 'group', 'group_id', 'site_team', 'field']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'assign takes type and one of user_id, role, group, group_id, site_team, field.'); END IF;
      IF (a ? 'user_id') AND (coalesce(a ->> 'user_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = a ->> 'user_id' AND u.status = 'active' AND u.deleted_at IS NULL)) THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/user_id', 'code', 'invalid', 'message', 'An active user.');
      END IF;
      IF (a ? 'role') AND NOT EXISTS (SELECT 1 FROM public.roles ro WHERE ro.code = a ->> 'role' AND ro.is_active) THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/role', 'code', 'invalid', 'message', 'An active role code.');
      END IF;
      IF (a ? 'group_id') AND NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id::text = a ->> 'group_id' AND g.is_active) THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/group_id', 'code', 'invalid', 'message', 'An active group.');
      END IF;
      IF (a ? 'field') AND coalesce(a ->> 'field', '') !~ '^field:[a-z][a-z0-9_]{1,60}$' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/field', 'code', 'invalid', 'message', 'field is field:<code>.');
      END IF;
      IF NOT (a ? 'user_id' OR a ? 'role' OR a ? 'group' OR a ? 'group_id'
              OR coalesce((a ->> 'site_team')::boolean, false) OR a ? 'field') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'required', 'message', 'assign needs user_id, role, group, site_team or field:<code>.');
      END IF;
    ELSIF t = 'transition' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'to_state']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'transition takes type and to_state.'); END IF;
      IF coalesce(a ->> 'to_state', '') NOT IN ('entry', 'review') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/to_state', 'code', 'invalid', 'message', 'to_state is entry or review (never approved or voided).');
      END IF;
    ELSIF t = 'create' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'register_key', 'record_type', 'fields', 'link_field']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'create takes type, register_key, record_type, fields and link_field.'); END IF;
      IF (a ? 'link_field') AND coalesce(a ->> 'link_field', '') !~ '^[a-z][a-z0-9_]{1,60}$' THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/link_field', 'code', 'invalid', 'message', 'link_field is a field code.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = a ->> 'register_key') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/register_key', 'code', 'invalid', 'message', 'A known register key.');
      END IF;
      IF (a ? 'fields') AND jsonb_typeof(a -> 'fields') <> 'object' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/fields', 'code', 'invalid', 'message', 'fields is an object.');
      END IF;
      IF (a ? 'record_type') AND jsonb_typeof(a -> 'record_type') <> 'string' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/record_type', 'code', 'invalid', 'message', 'record_type is a string.');
      END IF;
    ELSIF t = 'fill' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'field', 'value']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'fill takes type, field and value.'); END IF;
      IF coalesce(a ->> 'field', '') !~ '^[a-z][a-z0-9_]{1,60}$' OR NOT (a ? 'value') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/field', 'code', 'invalid', 'message', 'fill field is a field code and value is required.');
      END IF;
    ELSIF t = 'comment' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'text']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'comment takes type and text.'); END IF;
      IF length(btrim(coalesce(a ->> 'text', ''))) NOT BETWEEN 1 AND 1000 THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/text', 'code', 'invalid', 'message', '1 to 1000 chars.');
      END IF;
    ELSIF t = 'webhook' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'webhook takes only type.'); END IF;
    ELSE
      errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'An action is notify, escalate, email, webhook, assign, transition, create, fill, comment, link_proposal or pm_draft.');
    END IF;
  END LOOP;
  RETURN errs;
END $$;

-- ------------------------------------------------------------- bind (03)
-- Installs the claim/outbox triggers and the extended validator once the
-- 4297 tables exist. Called at the end of this migration and from the API
-- boot on a fresh install. Idempotent; returns what is bound.
CREATE OR REPLACE FUNCTION public.automation_core_bind() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bound jsonb := '[]'::jsonb; emit_oid oid; emit_def text;
BEGIN
  IF to_regclass('public.automation_flow_fires') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS a_automation_core_claim ON public.automation_flow_fires';
    EXECUTE 'CREATE TRIGGER a_automation_core_claim BEFORE INSERT ON public.automation_flow_fires
             FOR EACH ROW EXECUTE FUNCTION public.automation_core_claim_trg()';
    bound := bound || '"claim_trigger"'::jsonb;
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS a_automation_outbox_canonical ON public.automation_event_outbox';
    EXECUTE 'CREATE TRIGGER a_automation_outbox_canonical BEFORE INSERT ON public.automation_event_outbox
             FOR EACH ROW EXECUTE FUNCTION public.automation_outbox_canonical_trg()';
    bound := bound || '"outbox_trigger"'::jsonb;
  END IF;
  -- AUTO-06: pmo_automation_emit is a thin door over the one claim: it
  -- stores the subject on the outbox row (so the claim guard can evaluate
  -- subject.* conditions and run every action, not only notify), claims
  -- each matching flow once, and keeps the legacy notify loop only for
  -- notify-only flows the core did not execute. A failure leaves a visible
  -- pending outbox row instead of being swallowed by the demand trigger.
  -- Installed only over the notify-only body (or our own marker), so a
  -- later carrier that already fixed the door is never clobbered.
  -- Nested guard: the definition is read only after existence is proven,
  -- so a missing door can never raise inside pg_get_functiondef (SQL does
  -- not guarantee short-circuit evaluation of a compound condition).
  emit_oid := to_regprocedure('public.pmo_automation_emit(text,jsonb)');
  IF emit_oid IS NOT NULL
     AND to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    emit_def := pg_get_functiondef(emit_oid);
  END IF;
  IF emit_def IS NOT NULL
     AND to_regclass('public.automation_flows') IS NOT NULL
     AND (position('IS DISTINCT FROM ''notify''' IN emit_def) > 0
          OR position('999606 pmo wrapper' IN emit_def) > 0) THEN
    BEGIN
    EXECUTE $pmo$
CREATE OR REPLACE FUNCTION public.pmo_automation_emit(p_kind text, p_subject jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE kind_row jsonb; f public.automation_flows%ROWTYPE;
  claim_key text; claim_target text; occ text; notify_kind text;
  flows_n int := 0; fired_n int := 0; notified_n int := 0;
  errs jsonb := '[]'::jsonb; act jsonb; recips uuid[]; n int; subj jsonb;
  t_en text; t_ar text; b_en text; b_ar text;
BEGIN
  -- 999606 pmo wrapper
  IF to_regclass('public.automation_flows') IS NULL THEN
    RETURN jsonb_build_object('status','pending_until_automation_3471','fired',0);
  END IF;
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'pmo automation emit: a signed-in actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT e INTO kind_row FROM jsonb_array_elements(public.pmo_automation_kinds()) e
   WHERE e ->> 'kind' = p_kind;
  IF kind_row IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid',
        'message', 'kind is gate_decided or demand_accepted.'))));
  END IF;
  notify_kind := kind_row ->> 'notify_kind';
  claim_target := coalesce(p_subject ->> 'decision_id', p_subject ->> 'demand_id',
    p_subject ->> 'subject_id', p_subject ->> 'target', '');
  occ := coalesce(nullif(btrim(p_subject ->> 'occurrence_key'), ''),
    CASE p_kind WHEN 'gate_decided' THEN 'gate-decision:' || claim_target
                WHEN 'demand_accepted' THEN 'demand-accepted:' || claim_target
                ELSE p_kind || ':' || claim_target END);
  claim_key := 'event:' || occ;
  subj := coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('occurrence_key', occ);
  BEGIN
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status)
    VALUES ('pmo', p_kind, subj, public.automation_event_subject_key(subj, occ), occ, 'done')
    ON CONFLICT (dedupe_key) DO UPDATE SET subject = EXCLUDED.subject;
    FOR f IN SELECT * FROM public.automation_flows x
             WHERE x.enabled AND x.trigger ->> 'kind' = 'pmo_event'
               AND x.trigger ->> 'event' = p_kind ORDER BY x.code LOOP
      flows_n := flows_n + 1;
      INSERT INTO public.automation_flow_fires (rule_id, period_key, target)
      VALUES (f.id, claim_key, claim_target)
      ON CONFLICT (rule_id, period_key, target) DO NOTHING;
      IF NOT FOUND THEN CONTINUE; END IF;
      fired_n := fired_n + 1;
      FOR act IN SELECT e FROM jsonb_array_elements(f.actions) e LOOP
        IF act ->> 'type' IS DISTINCT FROM 'notify' THEN CONTINUE; END IF;
        IF (act -> 'audience' ->> 'type') = 'system_admin' THEN
          SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
        ELSE
          SELECT coalesce(array_agg((e #>> '{}')::uuid), '{}'::uuid[]) INTO recips
            FROM jsonb_array_elements(coalesce(subj -> 'recipient_ids', '[]'::jsonb)) e;
        END IF;
        IF coalesce(array_length(recips, 1), 0) = 0 THEN CONTINUE; END IF;
        t_en := replace(replace(replace(replace(coalesce(act ->> 'title_en', ''),
          '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')),
          '{{demand}}', coalesce(subj ->> 'demand_id', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        t_ar := replace(replace(replace(replace(coalesce(act ->> 'title_ar', ''),
          '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')),
          '{{demand}}', coalesce(subj ->> 'demand_id', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        b_en := replace(replace(replace(replace(coalesce(act ->> 'body_en', ''),
          '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')),
          '{{demand}}', coalesce(subj ->> 'demand_id', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        b_ar := replace(replace(replace(replace(coalesce(act ->> 'body_ar', ''),
          '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')),
          '{{demand}}', coalesce(subj ->> 'demand_id', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        n := public.notify_emit(recips, notify_kind, left(t_en, 200), left(b_en, 2000),
          act ->> 'link', NULL, NULL, 'pmo', 'title', NULL);
        notified_n := notified_n + n;
      END LOOP;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox
      (source, event, subject, subject_key, dedupe_key, status, last_error, available_at)
    VALUES ('pmo', p_kind, subj, public.automation_event_subject_key(subj, occ),
            occ, 'pending', left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO UPDATE
      SET status = 'pending', last_error = EXCLUDED.last_error, available_at = now();
    errs := errs || jsonb_build_object('error', left(SQLERRM, 500));
  END;
  RETURN jsonb_build_object('kind', p_kind, 'flows', flows_n, 'fired', fired_n,
    'notified', notified_n, 'errors', errs);
END $fn$ $pmo$;
    bound := bound || '"pmo_wrapper"'::jsonb;
    EXCEPTION WHEN insufficient_privilege THEN
      -- mig_probe / non-owner replay: the owner install binds at boot.
      bound := bound || '"pmo_wrapper_skipped_not_owner"'::jsonb;
    END;
  END IF;
  IF to_regprocedure('public.automation_flow_action_errs(jsonb,jsonb)') IS NOT NULL THEN
    BEGIN
      -- Lexicographic replay runs 999606 before 9998 defines the guard:
      -- carry the door when it exists (boot bind), else install plain and
      -- the 9998 sweep patches the door in later in the same replay.
      IF to_regprocedure('public.definer_door_guard(text,text)') IS NOT NULL THEN
        EXECUTE 'CREATE OR REPLACE FUNCTION public.automation_flow_action_errs(p_actions jsonb, p_trigger jsonb)
                 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
                 SET search_path = pg_catalog, public
                 AS $fn$
  -- door rule (9998, tighten only): guard first, original statement after.
  SELECT public.definer_door_guard(''signed'', ''automation_flow_action_errs'');
  SELECT public.automation_core_action_errs(p_actions, p_trigger)
$fn$';
      ELSE
        EXECUTE 'CREATE OR REPLACE FUNCTION public.automation_flow_action_errs(p_actions jsonb, p_trigger jsonb)
                 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
                 SET search_path = pg_catalog, public
                 AS $fn$ SELECT public.automation_core_action_errs(p_actions, p_trigger) $fn$';
      END IF;
      EXECUTE 'REVOKE EXECUTE ON FUNCTION public.automation_flow_action_errs(jsonb, jsonb) FROM PUBLIC';
      bound := bound || '"action_validator"'::jsonb;
    EXCEPTION WHEN insufficient_privilege THEN
      bound := bound || '"action_validator_skipped_not_owner"'::jsonb;
    END;
  END IF;
  RETURN jsonb_build_object('bound', bound);
END $$;

-- ------------------------------------------------- unified log/list (21)
-- One run log over fires, core runs, skips and the outbox, with retry.
-- (automation_runs / escalation_events do not exist on main; when a later
-- migration adds them they join this union -- noted, not faked.)
CREATE OR REPLACE FUNCTION public.automation_run_log_json(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'runs', coalesce((SELECT jsonb_agg(x ORDER BY at DESC) FROM (
      SELECT jsonb_build_object('kind', 'fire', 'rule_id', f.rule_id, 'code', r.code,
               'period_key', f.period_key, 'target', f.target, 'status', 'done',
               'correlation_id', f.rule_id::text || ':' || f.period_key || ':' || f.target,
               'at', f.fired_at) AS x, f.fired_at AS at
        FROM public.automation_flow_fires f
        LEFT JOIN public.automation_flows r ON r.id = f.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'core_run', 'rule_id', c.rule_id, 'code', r.code,
               'period_key', c.period_key, 'target', c.target, 'status', c.status,
               'actions_done', c.actions_done, 'correlation_id', c.correlation_id,
               'at', c.created_at), c.created_at
        FROM public.automation_core_runs c
        LEFT JOIN public.automation_flows r ON r.id = c.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'skip', 'rule_id', s.rule_id, 'code', r.code,
               'period_key', s.period_key, 'target', s.target, 'status', 'skipped',
               'reason', s.reason, 'detail', s.detail,
               'correlation_id', s.rule_id::text || ':' || s.period_key || ':' || s.target,
               'at', s.created_at), s.created_at
        FROM public.automation_flow_skips s
        LEFT JOIN public.automation_flows r ON r.id = s.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'outbox', 'source', o.source, 'event', o.event,
               'period_key', o.dedupe_key, 'target', o.subject ->> 'record_id',
               'status', o.status, 'attempts', o.attempts, 'detail', o.last_error,
               'correlation_id', o.dedupe_key, 'at', o.created_at), o.created_at
        FROM public.automation_event_outbox o
      ORDER BY at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) u), '[]'::jsonb),
    'skipped_conditions', (SELECT count(*) FROM public.automation_flow_skips WHERE reason = 'conditions'));
END $$;

-- Every enabled automation in one list: flows, alert rules, link triggers
-- (recipes live in an open carrier, not main -- read when the table exists).
CREATE OR REPLACE FUNCTION public.automation_all_rules_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE recipes jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF to_regclass('public.automation_recipes') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(jsonb_build_object(''kind'', ''recipe'', ''id'', id,
             ''code'', code, ''enabled'', enabled)), ''[]''::jsonb) FROM public.automation_recipes'
      INTO recipes;
  END IF;
  RETURN jsonb_build_object(
    'flows', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', 'flow', 'id', id, 'code', code,
                        'name_en', name_en, 'name_ar', name_ar, 'trigger', trigger,
                        'conditions', conditions, 'actions', actions, 'enabled', enabled)
                        ORDER BY code) FROM public.automation_flows), '[]'::jsonb),
    'alert_rules', CASE WHEN to_regprocedure('public.alert_rules_json()') IS NOT NULL
                        THEN public.alert_rules_json() ELSE '[]'::jsonb END,
    'link_triggers', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', 'link_trigger', 'id', id,
                                'enabled', enabled) ORDER BY id) FROM public.link_triggers), '[]'::jsonb),
    'recipes', recipes);
END $$;

-- Retry one failed/skipped occurrence: release the core claim and re-queue
-- the outbox row; the one drain re-fires it exactly once.
CREATE OR REPLACE FUNCTION public.automation_run_retry(p_correlation text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE parts text[]; n int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  parts := string_to_array(coalesce(p_correlation, ''), ':');
  IF array_length(parts, 1) >= 3 AND parts[1] ~* '^[0-9a-f-]{36}$' THEN
    DELETE FROM public.automation_core_runs
     WHERE rule_id = parts[1]::uuid
       AND period_key = array_to_string(parts[2:array_length(parts, 1) - 1], ':')
       AND target = parts[array_length(parts, 1)];
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'pending', available_at = now(), last_error = NULL
   WHERE dedupe_key = p_correlation OR dedupe_key = substr(p_correlation, 7);
  RETURN jsonb_build_object('released_claims', n, 'correlation_id', p_correlation);
END $$;

-- ------------------------------------------------------ chain packs (13)
-- Readiness: missing switches, inactive registers, roles without holders.
CREATE OR REPLACE FUNCTION public.automation_chain_pack_readiness(p_pack jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE missing jsonb := '[]'::jsonb; item text; orch jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO orch FROM public.settings WHERE key = 'automation.orchestration';
  FOR item IN SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_pack -> 'required_switches', '[]'::jsonb)) e LOOP
    IF coalesce((orch ->> item)::boolean, false) IS NOT TRUE THEN
      missing := missing || jsonb_build_object('kind', 'switch', 'key', item);
    END IF;
  END LOOP;
  FOR item IN SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_pack -> 'registers', '[]'::jsonb)) e LOOP
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions d
                    WHERE d.register_key = item AND d.is_active AND d.enabled) THEN
      missing := missing || jsonb_build_object('kind', 'register', 'key', item);
    END IF;
  END LOOP;
  FOR item IN SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_pack -> 'roles', '[]'::jsonb)) e LOOP
    IF NOT EXISTS (SELECT 1 FROM public.user_role_assignments a
                    JOIN public.roles ro ON ro.id = a.role_id AND ro.code = item AND ro.is_active
                    JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL
                   WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())) THEN
      missing := missing || jsonb_build_object('kind', 'role_holder', 'key', item);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('pack', p_pack ->> 'id', 'ready', jsonb_array_length(missing) = 0, 'missing', missing);
END $$;

-- Activate/deactivate are reversible: the previous enabled map is stored
-- and restored exactly. Flows themselves are created by the blueprint
-- apply door (ordinary automation flows, one engine).
CREATE OR REPLACE FUNCTION public.automation_chain_pack_set_active(
  p_pack text, p_codes jsonb, p_active boolean, p_reason text,
  p_switches jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prev jsonb; st record; orch jsonb; sw text; prev_sw jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO st FROM public.automation_chain_pack_state WHERE pack_key = p_pack FOR UPDATE;
  IF p_active THEN
    SELECT coalesce(jsonb_object_agg(code, enabled), '{}'::jsonb) INTO prev
      FROM public.automation_flows
     WHERE code IN (SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_codes, '[]'::jsonb)) e);
    -- Required orchestration switches go ON with the pack; their previous
    -- values are stored beside the flow map so deactivation restores both.
    SELECT value INTO orch FROM public.settings WHERE key = 'automation.orchestration';
    prev_sw := '{}'::jsonb;
    FOR sw IN SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_switches, '[]'::jsonb)) e LOOP
      IF sw IN ('enabled','assign','transition','create','fill','comment','escalate','email','webhook','event_intake','outbox') THEN
        prev_sw := prev_sw || jsonb_build_object(sw, coalesce((orch ->> sw)::boolean, false));
        orch := coalesce(orch, '{}'::jsonb) || jsonb_build_object(sw, true);
      END IF;
    END LOOP;
    IF prev_sw <> '{}'::jsonb THEN
      UPDATE public.settings SET value = orch, updated_at = now()
       WHERE key = 'automation.orchestration';
    END IF;
    prev := jsonb_build_object('flows', prev, 'switches', prev_sw);
    UPDATE public.automation_flows SET enabled = true, version = version + 1, updated_at = now()
     WHERE code IN (SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_codes, '[]'::jsonb)) e);
    INSERT INTO public.automation_chain_pack_state (pack_key, active, previous, flow_codes, activated_by, activated_at, updated_at)
    VALUES (p_pack, true, prev, coalesce(p_codes, '[]'::jsonb), public.app_actor(), now(), now())
    ON CONFLICT (pack_key) DO UPDATE SET active = true, previous = EXCLUDED.previous,
      flow_codes = EXCLUDED.flow_codes, activated_by = EXCLUDED.activated_by,
      activated_at = now(), updated_at = now();
  ELSE
    IF st.pack_key IS NULL THEN
      RETURN jsonb_build_object('pack', p_pack, 'active', false, 'restored', 0);
    END IF;
    UPDATE public.automation_flows f
       SET enabled = coalesce((coalesce(st.previous -> 'flows', st.previous) ->> f.code)::boolean, false),
           version = f.version + 1, updated_at = now()
     WHERE f.code IN (SELECT e #>> '{}' FROM jsonb_array_elements(st.flow_codes) e);
    IF coalesce(st.previous -> 'switches', '{}'::jsonb) <> '{}'::jsonb THEN
      SELECT value INTO orch FROM public.settings WHERE key = 'automation.orchestration';
      FOR sw IN SELECT key FROM jsonb_object_keys(st.previous -> 'switches') key LOOP
        orch := coalesce(orch, '{}'::jsonb)
          || jsonb_build_object(sw, coalesce((st.previous -> 'switches' ->> sw)::boolean, false));
      END LOOP;
      UPDATE public.settings SET value = orch, updated_at = now()
       WHERE key = 'automation.orchestration';
    END IF;
    UPDATE public.automation_chain_pack_state SET active = false, updated_at = now() WHERE pack_key = p_pack;
  END IF;
  PERFORM public.log_audit_write(
    CASE WHEN p_active THEN 'automation_chain_pack_activate' ELSE 'automation_chain_pack_deactivate' END,
    'automation_flow', NULL, NULL,
    jsonb_build_object('pack', p_pack, 'codes', coalesce(p_codes, st.flow_codes)), btrim(p_reason));
  RETURN jsonb_build_object('pack', p_pack, 'active', p_active);
END $$;

-- Test-with-record (22): match/no-match plus the actions that would run.
CREATE OR REPLACE FUNCTION public.automation_test_with_record(p_rule uuid, p_record uuid, p_subject jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; matched boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO r FROM public.automation_flows WHERE id = p_rule;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  matched := public.automation_conditions_match(r.conditions, p_record, coalesce(p_subject, '{}'::jsonb));
  RETURN jsonb_build_object('rule_id', r.id, 'code', r.code, 'record_id', p_record,
    'matched', matched,
    'condition_errors', public.automation_conditions_errors(r.conditions),
    'actions_that_would_run', CASE WHEN matched THEN r.actions ELSE '[]'::jsonb END);
END $$;

-- ------------------------------------------------------------ ownership
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'automation_conditions_errors(jsonb)',
    'automation_condition_value(uuid,jsonb,text)',
    'automation_conditions_match(jsonb,uuid,jsonb)',
    'automation_flow_conditions_match(uuid,uuid)',
    'automation_template_resolve(jsonb,uuid,jsonb)',
    'automation_assign_resolve(jsonb,uuid)',
    'automation_core_action_errs(jsonb,jsonb)',
    'automation_core_execute(uuid,text,text,uuid,jsonb)',
    'automation_core_claim_trg()',
    'automation_outbox_canonical_trg()',
    'automation_core_bind()',
    'automation_run_log_json(integer)',
    'automation_all_rules_json()',
    'automation_run_retry(text,text)',
    'automation_chain_pack_readiness(jsonb)',
    'automation_chain_pack_set_active(text,jsonb,boolean,text,jsonb)',
    'automation_test_with_record(uuid,uuid,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER TABLE public.automation_flow_skips OWNER TO sham_definer';
    EXECUTE 'ALTER TABLE public.automation_core_runs OWNER TO sham_definer';
    EXECUTE 'ALTER TABLE public.automation_chain_pack_state OWNER TO sham_definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'automation_core_bind()',
      'automation_run_log_json(integer)',
      'automation_all_rules_json()',
      'automation_run_retry(text,text)',
      'automation_chain_pack_readiness(jsonb)',
      'automation_chain_pack_set_active(text,jsonb,boolean,text,jsonb)',
      'automation_test_with_record(uuid,uuid,jsonb)',
      'automation_conditions_errors(jsonb)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END LOOP;
  END IF;
END $$;

-- Bind now on an upgrade install (tables exist); a fresh replay binds at
-- API boot through the same door.
SELECT public.automation_core_bind();
