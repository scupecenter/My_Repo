-- 0838_my_alert_rules (contract 0.15.838): personal alert rules, a rule builder per user (N-091). Notifications only, additive.
-- Mirror: db/sql/838_my_alert_rules.sql (kept identical to prisma/migrations/0838_my_alert_rules/migration.sql).
--
--   user_alert_rules       one row per personal rule: the owner, an optional register, the states to watch (entry, in_review, in_approval), a number of idle
--                          days (1 to 365), an optional label, on or off. A rule is never deleted: it is switched off (hide, never delete). At most 25 per person.
--   user_alert_rule_fires  LOG: one row per rule, day and record, so a rule tells a person once a day about a record and a repeat run adds nothing.
--   my_alert_rules()       the caller's own rules (the caller only).
--   my_alert_rule_save()   create (p_id null) or change (If-Match p_version) one of the caller's own rules. Needs the personal notification layer switched on
--                          by the administrator (notifications.personal allow_personal), the same switch as the personal types.
--   my_alert_rules_run()   called by the daily job: for every enabled rule of an active person, one in-app notification (kind alert_rule) for every CURRENT record
--                          the person created or that is pinned to the person (ball in court), in one of the watched states and idle for at least the days.
--                          The rule only ever sees the person's own records, so no record the person may not see is named.
-- RLS is enabled and forced on both tables (owner-only SELECT policy); the grants on users, register_records and register_definitions are column grants. No permission key, no role, no existing function is changed. The daily job step is added in jobs.service.

CREATE TABLE IF NOT EXISTS public.user_alert_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  label text CHECK (label IS NULL OR length(label) BETWEEN 1 AND 80),
  register_key text REFERENCES public.register_definitions(register_key) ON UPDATE CASCADE,
  states text[] NOT NULL CHECK (cardinality(states) BETWEEN 1 AND 3 AND states <@ ARRAY['entry', 'in_review', 'in_approval']),
  days integer NOT NULL CHECK (days BETWEEN 1 AND 365),
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_alert_rules_user_idx ON public.user_alert_rules (user_id);

CREATE TABLE IF NOT EXISTS public.user_alert_rule_fires (
  rule_id uuid NOT NULL REFERENCES public.user_alert_rules(id) ON DELETE CASCADE,
  period_key text NOT NULL,
  target text NOT NULL,
  fired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, period_key, target)
);

-- The cap of rules per person is a setting (Settings > Alerts > Policy, key max_alert_rules of notifications.personal, 1 to 100, default 25).
CREATE OR REPLACE FUNCTION my_alert_rule_cap() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN (public.notif_personal_cfg() ->> 'max_alert_rules') ~ '^[0-9]{1,3}$' THEN (public.notif_personal_cfg() ->> 'max_alert_rules')::integer ELSE 25 END
$$;
ALTER FUNCTION my_alert_rule_cap() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION my_alert_rule_cap() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION my_alert_rule_cap() TO pmis_definer;


CREATE OR REPLACE FUNCTION my_alert_rules() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'allowed', coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true),
    'max_rules', public.my_alert_rule_cap(),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'label', r.label, 'register_key', r.register_key, 'states', to_jsonb(r.states),
        'days', r.days, 'enabled', r.enabled, 'version', r.version, 'created_at', r.created_at) ORDER BY r.created_at, r.id)
      FROM public.user_alert_rules r WHERE r.user_id = a), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION my_alert_rule_save(p_rule jsonb, p_id uuid DEFAULT NULL, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor(); cur public.user_alert_rules; errs jsonb := '[]'::jsonb; rid uuid; st text[]; lbl text; rk text; dy integer;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION 'personal notification settings are switched off by the administrator' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_rule IS NULL OR jsonb_typeof(p_rule) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The rule is a JSON object.'))));
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.user_alert_rules x WHERE x.id = p_id AND x.user_id = a FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NULL OR p_version <> cur.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The rule changed since you read it. Reload and try again.'));
    END IF;
  ELSIF (SELECT count(*) FROM public.user_alert_rules x WHERE x.user_id = a) >= public.my_alert_rule_cap() THEN
    errs := errs || jsonb_build_object('path', '/', 'code', 'too_many', 'message', 'The rule limit is reached. Switch one off or change it instead.');
  END IF;

  lbl := nullif(btrim(coalesce(p_rule ->> 'label', '')), '');
  IF lbl IS NOT NULL AND length(lbl) > 80 THEN errs := errs || jsonb_build_object('path', '/label', 'code', 'too_long', 'message', 'At most 80 characters.'); END IF;
  rk := nullif(btrim(coalesce(p_rule ->> 'register_key', '')), '');
  IF rk IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = rk) THEN
    errs := errs || jsonb_build_object('path', '/register_key', 'code', 'invalid', 'message', 'A known register key, or none for every register.');
  END IF;
  IF coalesce(p_rule ->> 'days', '') !~ '^[0-9]{1,4}$' OR NOT ((p_rule ->> 'days')::int BETWEEN 1 AND 365) THEN
    errs := errs || jsonb_build_object('path', '/days', 'code', 'invalid', 'message', 'days is 1 to 365.');
  ELSE dy := (p_rule ->> 'days')::int; END IF;
  IF jsonb_typeof(p_rule -> 'states') IS DISTINCT FROM 'array' OR jsonb_array_length(p_rule -> 'states') NOT BETWEEN 1 AND 3
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_rule -> 'states') s WHERE s NOT IN ('entry', 'in_review', 'in_approval')) THEN
    errs := errs || jsonb_build_object('path', '/states', 'code', 'invalid', 'message', 'One to three of entry, in_review, in_approval.');
  ELSE
    SELECT array_agg(DISTINCT s ORDER BY s) INTO st FROM jsonb_array_elements_text(p_rule -> 'states') s;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.user_alert_rules (user_id, label, register_key, states, days, enabled)
    VALUES (a, lbl, rk, st, dy, coalesce((p_rule ->> 'enabled')::boolean, true)) RETURNING user_alert_rules.id INTO rid;
  ELSE
    rid := p_id;
    UPDATE public.user_alert_rules x SET label = lbl, register_key = rk, states = st, days = dy, enabled = coalesce((p_rule ->> 'enabled')::boolean, x.enabled),
      version = x.version + 1, updated_at = now() WHERE x.id = rid;
  END IF;
  RETURN (SELECT jsonb_build_object('id', x.id, 'version', x.version) FROM public.user_alert_rules x WHERE x.id = rid);
END $$;

CREATE OR REPLACE FUNCTION my_alert_rules_run(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d date := coalesce(p_day, public.cal_today()); r record; c record; n integer := 0; k integer;
BEGIN
  -- door rule (tighten only): a signed-in person, or the signed daily job (via = job with a job_name); a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'my_alert_rules_run: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN RETURN 0; END IF;
  FOR r IN SELECT x.*, ux.locale FROM public.user_alert_rules x
             JOIN public.users ux ON ux.id = x.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
           WHERE x.enabled ORDER BY x.id LOOP
    FOR c IN SELECT rec.id, rec.register_key, rec.state, rec.data, rec.entity_id, def.module_key
               FROM public.register_records rec JOIN public.register_definitions def ON def.register_key = rec.register_key
             WHERE rec.state = ANY (r.states) AND (r.register_key IS NULL OR rec.register_key = r.register_key)
               AND (rec.created_by = r.user_id OR rec.ball_in_court_user_id = r.user_id)
               AND rec.updated_at <= now() - make_interval(days => r.days)
               AND (rec.is_current OR rec.state <> 'approved')
             ORDER BY rec.id LOOP
      INSERT INTO public.user_alert_rule_fires (rule_id, period_key, target) VALUES (r.id, 'day:' || d::text, c.id::text) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN CONTINUE; END IF;
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      VALUES (r.user_id, 'in_app', 'alert_rule', 'A record of yours has been idle',
              coalesce(r.label || ': ', '') || c.register_key || ' ' || coalesce(c.data ->> 'code', c.data ->> 'name', c.entity_id::text) || ' has been in ' || c.state
                || ' for at least ' || r.days || ' days.',
              '/registers/' || c.register_key, c.module_key);
      n := n + 1;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

ALTER TABLE public.user_alert_rules OWNER TO pmis_definer;
ALTER TABLE public.user_alert_rule_fires OWNER TO pmis_definer;
REVOKE ALL ON public.user_alert_rules, public.user_alert_rule_fires FROM PUBLIC;
-- Row security, deny by default (RULE-59 least privilege): RLS is enabled and FORCED on both tables. The only policy is owner-only SELECT (a person sees only their own rules,
-- and the fires of their own rules). There is no insert, update or delete policy: only the definer functions above (BYPASSRLS owner, the pattern of 254 and 1181) write.
-- pmis_app has no grant on either table (REVOKEd below), so the policy is a second lock, not the only one.
ALTER TABLE public.user_alert_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_alert_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE public.user_alert_rule_fires ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_alert_rule_fires FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_owner_select ON public.user_alert_rules;
CREATE POLICY rls_owner_select ON public.user_alert_rules FOR SELECT USING (user_id = public.app_actor());
DROP POLICY IF EXISTS rls_owner_select ON public.user_alert_rule_fires;
CREATE POLICY rls_owner_select ON public.user_alert_rule_fires FOR SELECT USING (EXISTS (SELECT 1 FROM public.user_alert_rules r WHERE r.id = rule_id AND r.user_id = public.app_actor()));
GRANT SELECT, INSERT, UPDATE ON public.user_alert_rules TO pmis_definer;
GRANT SELECT, INSERT ON public.user_alert_rule_fires TO pmis_definer;
-- Least privilege: the functions read only these columns of other people's tables (column grants, not the whole table). users: the owner's status, locale and break-glass flag.
-- register_records: the columns of the rule match. register_definitions: the key and module. Nothing else of these tables is reachable through this feature.
GRANT SELECT (id, status, deleted_at, is_break_glass, locale) ON public.users TO pmis_definer;
GRANT SELECT (id, register_key, state, data, entity_id, created_by, ball_in_court_user_id, updated_at, is_current) ON public.register_records TO pmis_definer;
GRANT SELECT (register_key, module_key) ON public.register_definitions TO pmis_definer;
GRANT INSERT ON public.notifications TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['my_alert_rules()', 'my_alert_rule_save(jsonb,uuid,integer)', 'my_alert_rules_run(date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.user_alert_rules, public.user_alert_rule_fires FROM pmis_app;   -- only the functions above reach the rows
    GRANT EXECUTE ON FUNCTION my_alert_rules(), my_alert_rule_save(jsonb, uuid, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION my_alert_rules_run(date) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the rules are a personal preference (KEEP, as the personal notification choices); the fires are a LOG kept on a reset.
-- data_reset_plan() is an accumulating function: patched in place, idempotently, with an anchor check.
-- The org settings function learns the new key (patched in place; the anchors are checked, a second run changes nothing).
DO $$
DECLARE def text; reg regprocedure := to_regprocedure('public.notif_personal_set(jsonb,integer,text)');
BEGIN
  def := pg_get_functiondef(reg);
  IF position('max_alert_rules' IN def) = 0 THEN
    IF position('ap boolean; ad boolean;' IN def) = 0 OR position('  nv := (bef ->> ''version'')::integer + 1;' IN def) = 0 OR position('''decision_retention_days'', r, ''version'', nv' IN def) = 0 THEN
      RAISE EXCEPTION 'notif_personal_set: an anchor was not found, patch not applied';
    END IF;
    def := replace(def, 'ap boolean; ad boolean;', 'ap boolean; ad boolean; mr integer;');
    def := replace(def, E'  nv := (bef ->> ''version'')::integer + 1;',
      E'  mr := CASE WHEN (p_cfg ->> ''max_alert_rules'') ~ ''^[0-9]{1,3}$'' THEN (p_cfg ->> ''max_alert_rules'')::integer WHEN p_cfg ? ''max_alert_rules'' THEN -1 ELSE coalesce((bef ->> ''max_alert_rules'')::integer, 25) END;\n'
      || E'  IF mr NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION ''max_alert_rules is 1 to 100'' USING ERRCODE = ''check_violation''; END IF;\n'
      || E'  nv := (bef ->> ''version'')::integer + 1;');
    def := replace(def, '''decision_retention_days'', r, ''version'', nv', '''decision_retention_days'', r, ''max_alert_rules'', mr, ''version'', nv');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_alert_rules''' IN def) = 0 THEN
    IF position('''notification_user_prefs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''notification_user_prefs''', '''notification_user_prefs'', ''user_alert_rules''');
  END IF;
  IF position('''user_alert_rule_fires''' IN def) = 0 THEN
    IF position('''notification_decisions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    def := replace(def, '''notification_decisions''', '''notification_decisions'', ''user_alert_rule_fires''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.user_alert_rules, public.user_alert_rule_fires TO pmis_reset_owner;

-- Q441: the mail kind 'alert_rule' written by my_alert_rules_run() joins mail_kind_catalogue(), patched in place and idempotently (the anchor is checked: it raises when
-- the end of the kind list is not found). This runs after 824, which redefines the whole catalogue.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''alert_rule''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''alert_rule''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;
