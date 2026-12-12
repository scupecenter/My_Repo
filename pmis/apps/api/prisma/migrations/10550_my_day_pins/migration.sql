-- 10550_my_day_pins (C5-12): "Pin to My Day" — pin a task/item of the My Day page into a pinned
-- section at the top of the page, per user, with PMO items in the same store.
-- Sources are the six page sources of M5-7 plus the seventh (meetings, C5-13) and the PMO boxes:
--   task (late, due_today), approval (awaiting, gate_decisions, pmo_approvals),
--   notification (inbox), daily_plan (daily_plan), meeting (meetings),
--   benefit_review (benefit_reviews), risk_escalation (risk_escalations).
-- A pin is (user, kind, ref_id): a task/approval is its task uuid; a notification its uuid; a daily-plan
-- row is "YYYY-MM-DD:site_uuid"; a meeting / benefit review / risk escalation is its record uuid.
-- ui.features gains one key in the my_day section (patched in place, idempotently):
--   pins_limit (integer 1-50, default 20) — the declared maximum of pins per user.
-- Reads resolve every pin under the caller's rights and region scope (my_day_pins_json, via
-- my_day_pin_resolve_json): a pin whose item is gone, hidden by a lost right/region, or has no source
-- yet (benefit reviews, risk escalations) comes back resolved:false with its reason — never leaked,
-- never silently dropped. Writes go through the SECURITY DEFINER functions only (pmis_app holds no
-- direct grant on the table, the C5-10 pattern); the caller can only ever touch their own rows: the
-- service passes the session user id, never a body value. Pins are the caller's own prefs, so no
-- audit_log rows are written (the dashboard/profile pins are unaudited the same way).
-- Mirror: db/sql/10550_my_day_pins.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $outer$
DECLARE
  def text;
  seed_marker text := '"my_day": {"enabled": true, "change_days": 3}';
  seed_add text := '"my_day": {"enabled": true, "change_days": 3, "pins_limit": 20}';
  seed_marker13 text := '"my_day": {"enabled": true, "change_days": 3, "meetings_box": true, "meetings_limit": 8}';
  seed_add13 text := '"my_day": {"enabled": true, "change_days": 3, "meetings_box": true, "meetings_limit": 8, "pins_limit": 20}';
  key_marker text := 'IF kk NOT IN (''enabled'', ''change_days'') THEN';
  key_add text := 'IF kk NOT IN (''enabled'', ''change_days'', ''pins_limit'') THEN';
  key_marker13 text := 'IF kk NOT IN (''enabled'', ''change_days'', ''meetings_box'', ''meetings_limit'') THEN';
  key_add13 text := 'IF kk NOT IN (''enabled'', ''change_days'', ''meetings_box'', ''meetings_limit'', ''pins_limit'') THEN';
  val_marker text := 'errs := errs || public.reg_err_item(''/sections/my_day/change_days'', ''out_of_range'', ''From 1 to 30 days.'');';
  close_seq text := '      END IF;' || chr(10) || '    END IF;';
  off integer;
  tail text;
  cpos integer;
  ins integer;
  val_add text := $blk$
      IF s -> 'pins_limit' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'pins_limit') IS DISTINCT FROM 'number' OR (s ->> 'pins_limit') !~ '^[0-9]+$' THEN
          errs := errs || public.reg_err_item('/sections/my_day/pins_limit', 'invalid', 'A whole number from 1 to 50.');
        ELSIF (s ->> 'pins_limit')::integer < 1 OR (s ->> 'pins_limit')::integer > 50 THEN
          errs := errs || public.reg_err_item('/sections/my_day/pins_limit', 'out_of_range', 'From 1 to 50 pins.');
        END IF;
      END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('pins_limit' IN def) = 0 THEN
    IF position(seed_marker IN def) > 0 THEN
      EXECUTE replace(def, seed_marker, seed_add);
    ELSIF position(seed_marker13 IN def) > 0 THEN
      -- C5-13 (10560) landed first: the meetings keys are already in the seed.
      EXECUTE replace(def, seed_marker13, seed_add13);
    ELSE RAISE EXCEPTION 'ui_features_seed() has no my_day section to patch'; END IF;
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('pins_limit' IN def) = 0 THEN
    IF position(key_marker IN def) > 0 THEN
      def := replace(def, key_marker, key_add);
    ELSIF position(key_marker13 IN def) > 0 THEN
      def := replace(def, key_marker13, key_add13);
    ELSE RAISE EXCEPTION 'ui_features_validate() has no my_day key list to patch'; END IF;
    IF position(val_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day change_days check to patch'; END IF;
    -- The change_days out_of_range line sits inside an ELSIF branch: appending after it would
    -- only check pins_limit while change_days is out of range. Insert after the change_days
    -- block closes instead (the first '      END IF;\n    END IF;' after the marker — the same
    -- place whether or not the meetings block of C5-13 landed first).
    off := position(val_marker IN def);
    tail := substr(def, off);
    cpos := position(close_seq IN tail);
    IF cpos = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day change_days close to patch'; END IF;
    ins := off + cpos - 1 + length('      END IF;' || chr(10));
    def := substr(def, 1, ins - 1) || ltrim(val_add, chr(10)) || substr(def, ins);
    EXECUTE def;
  END IF;
END $outer$;

CREATE TABLE IF NOT EXISTS public.my_day_pins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('task', 'approval', 'notification', 'daily_plan', 'meeting', 'benefit_review', 'risk_escalation')),
  ref_id text NOT NULL CHECK (length(ref_id) BETWEEN 1 AND 100),
  source_box text NOT NULL CHECK (source_box IN ('late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'meetings', 'gate_decisions', 'benefit_reviews', 'risk_escalations', 'pmo_approvals')),
  position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, ref_id),
  CHECK (
    (kind = 'task' AND source_box IN ('late', 'due_today'))
    OR (kind = 'approval' AND source_box IN ('awaiting', 'gate_decisions', 'pmo_approvals'))
    OR (kind = 'notification' AND source_box = 'inbox')
    OR (kind = 'daily_plan' AND source_box = 'daily_plan')
    OR (kind = 'meeting' AND source_box = 'meetings')
    OR (kind = 'benefit_review' AND source_box = 'benefit_reviews')
    OR (kind = 'risk_escalation' AND source_box = 'risk_escalations')
  )
);
CREATE INDEX IF NOT EXISTS my_day_pins_user ON public.my_day_pins (user_id, position);

-- The declared maximum of pins per user (ui.features my_day.pins_limit, default 20, 1-50).
CREATE OR REPLACE FUNCTION public.my_day_pins_limit() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN (feat ->> 'pins_limit') ~ '^[0-9]+$'
              THEN greatest(1, least(50, (feat ->> 'pins_limit')::integer))
              ELSE 20 END
  FROM (SELECT coalesce((SELECT s.value -> 'sections' -> 'my_day' FROM public.settings s WHERE s.key = 'ui.features'), '{}'::jsonb) AS feat) q
$$;

-- One pin, resolved under the caller's rights and region scope (p_site_regions / p_appr_regions are
-- NULL for "every region", the same NULL the AccessService answers). The shape is stable: label,
-- link, state and level_kind are null when they do not apply; reason is null when resolved.
-- Reasons: gone (no such item), no_access (exists but outside the caller's scope or no longer
-- actionable), no_source (benefit reviews / risk escalations: the box has no source on the server yet).
CREATE OR REPLACE FUNCTION public.my_day_pin_resolve_json(
  p_user uuid, p_kind text, p_ref text, p_source_box text,
  p_site_regions integer[], p_appr_regions integer[], p_is_admin boolean
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  base jsonb := jsonb_build_object('kind', p_kind, 'ref_id', p_ref, 'source_box', p_source_box,
                                   'resolved', false, 'reason', 'gone', 'label', NULL, 'link', NULL,
                                   'state', NULL, 'level_kind', NULL);
  r jsonb;
  exists_any boolean;
  d text;
  site_id uuid;
BEGIN
  IF p_kind = 'task' THEN
    SELECT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_ref::uuid) INTO exists_any;
    SELECT jsonb_build_object('label', s.site_code || ' ' || td.code || ' · ' || coalesce(td.name_en, ''),
                              'link', '/my-work', 'state', t.state::text, 'level_kind', NULL)
      INTO r
      FROM public.task_instances t
      JOIN public.sites s ON s.id = t.site_id
      JOIN public.task_definitions td ON td.id = t.task_def_id
      WHERE t.id = p_ref::uuid AND (p_site_regions IS NULL OR t.region_id = ANY(p_site_regions));
    IF r IS NOT NULL THEN RETURN base || jsonb_build_object('resolved', true, 'reason', NULL) || r; END IF;
    RETURN base || jsonb_build_object('reason', CASE WHEN exists_any THEN 'no_access' ELSE 'gone' END);

  ELSIF p_kind = 'approval' THEN
    SELECT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_ref::uuid) INTO exists_any;
    SELECT jsonb_build_object('label', s.site_code || ' ' || td.code || ' · ' || coalesce(td.name_en, ''),
                              'link', '/approvals', 'state', t.state::text,
                              'level_kind', CASE WHEN kk.kind = 'approve' THEN 'approve' ELSE 'review' END)
      INTO r
      FROM public.task_instances t
      JOIN public.sites s ON s.id = t.site_id
      JOIN public.task_definitions td ON td.id = t.task_def_id
      JOIN LATERAL (SELECT wf_kind(CASE WHEN t.path_frozen_at IS NULL THEN wf_levels_live(t.id) ELSE t.levels_required END,
                                   greatest(t.current_level, 1)) AS kind) kk ON true
      WHERE t.id = p_ref::uuid AND t.state IN ('in_review', 'in_approval')
        AND (p_site_regions IS NULL OR t.region_id = ANY(p_site_regions))
        AND (p_appr_regions IS NULL OR t.region_id = ANY(p_appr_regions))
        AND (
          (wf_rule(t.id, kk.kind)::text = 'all_members' AND EXISTS (
            SELECT 1 FROM task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round
              AND v.user_id = p_user AND v.voted_at IS NULL))
          OR (wf_rule(t.id, kk.kind)::text <> 'all_members' AND wf_is_eligible(t.id, kk.kind, p_user)
              AND (t.ball_in_court_user_id IS NULL OR t.ball_in_court_user_id = p_user
                   OR NOT wf_is_eligible(t.id, kk.kind, t.ball_in_court_user_id)))
          OR (p_is_admin AND wf_has_holder(t.id, kk.kind) = false)
        );
    IF r IS NOT NULL THEN RETURN base || jsonb_build_object('resolved', true, 'reason', NULL) || r; END IF;
    RETURN base || jsonb_build_object('reason', CASE WHEN exists_any THEN 'no_access' ELSE 'gone' END);

  ELSIF p_kind = 'notification' THEN
    SELECT EXISTS (SELECT 1 FROM public.notifications n WHERE n.id = p_ref::uuid AND n.user_id = p_user) INTO exists_any;
    SELECT jsonb_build_object('label', left(n.title, 200), 'link', coalesce(n.link, '/inbox'), 'state', NULL, 'level_kind', NULL)
      INTO r
      FROM public.notifications n
      WHERE n.id = p_ref::uuid AND n.user_id = p_user AND n.channel = 'in_app'
        AND (n.module_key IS NULL OR (
          SELECT CASE WHEN regs IS NULL THEN true
                      WHEN cardinality(regs) = 0 THEN false
                      ELSE n.region_id IS NULL OR n.region_id = ANY(regs) END
          FROM (SELECT wf_actor_regions(n.module_key, 'view'::"PermissionAction") AS regs) q
        ));
    IF r IS NOT NULL THEN RETURN base || jsonb_build_object('resolved', true, 'reason', NULL) || r; END IF;
    RETURN base || jsonb_build_object('reason', CASE WHEN exists_any THEN 'no_access' ELSE 'gone' END);

  ELSIF p_kind = 'daily_plan' THEN
    d := split_part(p_ref, ':', 1);
    IF d !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR split_part(p_ref, ':', 2) !~ '^[0-9a-f-]{36}$' THEN
      RETURN base;
    END IF;
    site_id := split_part(p_ref, ':', 2)::uuid;
    SELECT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = site_id) INTO exists_any;
    SELECT jsonb_build_object('label', s.site_code || CASE WHEN coalesce(s.name, '') = '' THEN '' ELSE ' · ' || s.name END,
                              'link', '/my-work/daily-plan?date=' || d, 'state', NULL, 'level_kind', NULL)
      INTO r
      FROM public.sites s
      WHERE s.id = site_id AND s.is_active AND (p_site_regions IS NULL OR s.region_id = ANY(p_site_regions));
    IF r IS NOT NULL THEN RETURN base || jsonb_build_object('resolved', true, 'reason', NULL) || r; END IF;
    RETURN base || jsonb_build_object('reason', CASE WHEN exists_any THEN 'no_access' ELSE 'gone' END);

  ELSIF p_kind = 'meeting' THEN
    SELECT EXISTS (SELECT 1 FROM public.register_records r WHERE r.id = p_ref::uuid AND r.register_key = 'meetings' AND r.is_current) INTO exists_any;
    SELECT jsonb_build_object('label', left(coalesce(r.data ->> 'title', 'Meeting'), 80),
                              'link', '/registers/meetings/records/' || r.id::text, 'state', NULL, 'level_kind', NULL)
      INTO r
      FROM public.register_records r
      WHERE r.id = p_ref::uuid AND r.register_key = 'meetings' AND r.is_current
        AND EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'meetings' AND enabled)
        AND (r.data ->> 'organiser' = p_user::text
             OR (jsonb_typeof(r.data -> 'attendee_users') = 'array' AND r.data -> 'attendee_users' ? p_user::text));
    IF r IS NOT NULL THEN RETURN base || jsonb_build_object('resolved', true, 'reason', NULL) || r; END IF;
    RETURN base || jsonb_build_object('reason', CASE WHEN exists_any THEN 'no_access' ELSE 'gone' END);

  ELSIF p_kind IN ('benefit_review', 'risk_escalation') THEN
    -- No source on the server yet (M5-7, P5-6): the pin stays so it lights up when the source lands.
    RETURN base || jsonb_build_object('reason', 'no_source');

  ELSE
    RETURN base;
  END IF;
END $$;

-- The caller's pins in pin order, with the limit and the count.
CREATE OR REPLACE FUNCTION public.my_day_pins_json(
  p_user uuid, p_site_regions integer[], p_appr_regions integer[], p_is_admin boolean
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  pins jsonb;
  cnt integer;
BEGIN
  SELECT coalesce(jsonb_agg(public.my_day_pin_resolve_json(p_user, p.kind, p.ref_id, p.source_box, p_site_regions, p_appr_regions, p_is_admin)
                            || jsonb_build_object('position', p.position)
                            ORDER BY p.position, p.created_at), '[]'::jsonb),
         count(*)
    INTO pins, cnt
    FROM public.my_day_pins p WHERE p.user_id = p_user;
  RETURN jsonb_build_object('pins', pins, 'pins_limit', public.my_day_pins_limit(), 'count', cnt);
END $$;

-- Add one pin. The target must resolve first (an unresolvable target comes back resolved:false and
-- the service answers 422); a duplicate add is idempotent and returns the existing pin; at the cap
-- the insert takes no row and the answer carries limited:true for the service to answer 422.
CREATE OR REPLACE FUNCTION public.my_day_pin_add(
  p_user uuid, p_kind text, p_ref text, p_source_box text,
  p_site_regions integer[], p_appr_regions integer[], p_is_admin boolean
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  res jsonb;
  lim integer := public.my_day_pins_limit();
  pos integer;
  n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('my_day_pins:' || p_user::text));
  res := public.my_day_pin_resolve_json(p_user, p_kind, p_ref, p_source_box, p_site_regions, p_appr_regions, p_is_admin);
  IF NOT coalesce((res ->> 'resolved')::boolean, false) THEN RETURN res; END IF;
  INSERT INTO public.my_day_pins (user_id, kind, ref_id, source_box, position)
  SELECT p_user, p_kind, p_ref, p_source_box,
         coalesce((SELECT max(position) FROM public.my_day_pins WHERE user_id = p_user), -1) + 1
  WHERE (SELECT count(*) FROM public.my_day_pins WHERE user_id = p_user) < lim
  ON CONFLICT (user_id, kind, ref_id) DO NOTHING
  RETURNING position INTO pos;
  IF pos IS NULL THEN
    SELECT count(*) INTO n FROM public.my_day_pins WHERE user_id = p_user;
    IF n >= lim THEN RETURN jsonb_build_object('limited', true, 'pins_limit', lim); END IF;
    SELECT position INTO pos FROM public.my_day_pins WHERE user_id = p_user AND kind = p_kind AND ref_id = p_ref;
  END IF;
  RETURN res || jsonb_build_object('position', pos);
END $$;

-- Remove one pin; true when a row was removed.
CREATE OR REPLACE FUNCTION public.my_day_pin_remove(p_user uuid, p_kind text, p_ref text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('my_day_pins:' || p_user::text));
  DELETE FROM public.my_day_pins WHERE user_id = p_user AND kind = p_kind AND ref_id = p_ref;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END $$;

-- Reorder the caller's pins: the given list must hold exactly the pins the caller has now
-- (same kind + ref_id set), in the new order. False when the sets differ; nothing is written then.
CREATE OR REPLACE FUNCTION public.my_day_pins_reorder(p_user uuid, p_pins jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n_have integer;
  n_want integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('my_day_pins:' || p_user::text));
  SELECT count(*) INTO n_have FROM public.my_day_pins WHERE user_id = p_user;
  SELECT count(*) INTO n_want FROM jsonb_array_elements(p_pins);
  IF n_have <> n_want THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_pins) AS w(j)
             WHERE NOT EXISTS (SELECT 1 FROM public.my_day_pins p
                               WHERE p.user_id = p_user AND p.kind = w.j ->> 'kind' AND p.ref_id = w.j ->> 'ref_id')) THEN
    RETURN false;
  END IF;
  UPDATE public.my_day_pins p SET position = w.ord - 1
  FROM jsonb_array_elements(p_pins) WITH ORDINALITY AS w(j, ord)
  WHERE p.user_id = p_user AND p.kind = w.j ->> 'kind' AND p.ref_id = w.j ->> 'ref_id';
  RETURN true;
END $$;

ALTER TABLE public.my_day_pins OWNER TO pmis_definer;
REVOKE ALL ON public.my_day_pins FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.my_day_pins TO pmis_definer;
REVOKE ALL ON public.my_day_pins FROM pmis_app;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'my_day_pins_limit()',
    'my_day_pin_resolve_json(uuid, text, text, text, integer[], integer[], boolean)',
    'my_day_pins_json(uuid, integer[], integer[], boolean)',
    'my_day_pin_add(uuid, text, text, text, integer[], integer[], boolean)',
    'my_day_pin_remove(uuid, text, text)',
    'my_day_pins_reorder(uuid, jsonb)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.my_day_pins_limit() TO pmis_app;
  GRANT EXECUTE ON FUNCTION public.my_day_pin_resolve_json(uuid, text, text, text, integer[], integer[], boolean) TO pmis_app;
  GRANT EXECUTE ON FUNCTION public.my_day_pins_json(uuid, integer[], integer[], boolean) TO pmis_app;
  GRANT EXECUTE ON FUNCTION public.my_day_pin_add(uuid, text, text, text, integer[], integer[], boolean) TO pmis_app;
  GRANT EXECUTE ON FUNCTION public.my_day_pin_remove(uuid, text, text) TO pmis_app;
  GRANT EXECUTE ON FUNCTION public.my_day_pins_reorder(uuid, jsonb) TO pmis_app;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('my_day_pins_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section my_day gains pins_limit; my_day_pins + pin functions added'),
        'Pin to My day — per-user pins with rights-checked resolution (migration 10550, C5-12, contract 0.15.10550).');
