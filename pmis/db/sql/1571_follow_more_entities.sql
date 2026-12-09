-- 1571_follow_more_entities: R6 (REN-1a) Follow on more entities. Design = Instinct as tech lead.
--   Follow works for a snag, an issue and a risk, like a site or a register record. Off by default: ui.features section `follow_more` {enabled, snag, issue, risk}.
--   1. watches: the entity_type check gains 'snag', 'issue', 'risk' (entity_id = the row id); a new column `snap` (text) holds a short fingerprint of what the follower last saw.
--      The table keeps its row-level security and its definer-only writes (nobody but x_follow / x_unfollow writes it).
--   2. x_follow and x_unfollow are replaced in place (same name, same arguments, same owner and same grants: NO new grant). The new types are refused while the switch or the type is off; only what the
--      caller can read can be followed (snag and issue: the Sites regions; risk: the Risks register module regions).
--   3. follow_change_alerts(timestamptz) is definer only and is called by the hourly notif_policy_tick (patched in place). No trigger: it compares the fingerprint (status, dates, owner) with `snap`, and a change
--      sends ONE `followed_change` notice to the follower (only while they can still read it) and stores the new fingerprint. The first run after a follow only stores the fingerprint.
-- Mirror: apps/api/prisma/migrations/1571_follow_more_entities/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE cname text;
BEGIN
  FOR cname IN SELECT c.conname FROM pg_constraint c WHERE c.conrelid = 'public.watches'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%entity_type%register_record%' AND pg_get_constraintdef(c.oid) NOT LIKE '%register_key%' LOOP
    EXECUTE format('ALTER TABLE public.watches DROP CONSTRAINT %I', cname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.watches'::regclass AND conname = 'watches_entity_type_more') THEN
    ALTER TABLE public.watches ADD CONSTRAINT watches_entity_type_more CHECK (entity_type IN ('site', 'register_record', 'snag', 'issue', 'risk'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'watches' AND column_name = 'snap') THEN
    ALTER TABLE public.watches ADD COLUMN snap text;
  END IF;
END $$;

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"follow_more": {"enabled": false, "snag": true, "issue": true, "risk": true}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''follow_more'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'follow_more';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/follow_more', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'snag', 'issue', 'risk') THEN
          errs := errs || public.reg_err_item('/sections/follow_more/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/follow_more/' || kk, 'invalid', 'true or false.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"follow_more"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/follow_more' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

GRANT SELECT ON public.snags, public.issues, public.risks TO pmis_definer;

-- is the type on? (the switch and the type)
CREATE OR REPLACE FUNCTION follow_more_on(p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH cfg AS (SELECT s.value -> 'sections' -> 'follow_more' AS f FROM public.settings s WHERE s.key = 'ui.features')
  SELECT coalesce(((SELECT f FROM cfg) ->> 'enabled')::boolean, false)
     AND coalesce(((SELECT f FROM cfg) ->> p_type)::boolean, true)
$$;

-- the fingerprint and the label of a followed snag, issue or risk (null when the row is gone)
CREATE OR REPLACE FUNCTION follow_more_state(p_type text, p_id uuid) RETURNS TABLE (snap text, label text, site_id uuid, region_id integer, is_global boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_type = 'snag' THEN
    RETURN QUERY SELECT md5(concat_ws('|', s.status::text, s.target_date::text, s.ball_in_court_user_id::text, s.severity, s.version::text)), coalesce(s.title, left(s.description, 60)), s.site_id, s.region_id, false FROM public.snags s WHERE s.id = p_id;
  ELSIF p_type = 'issue' THEN
    RETURN QUERY SELECT md5(concat_ws('|', i.status::text, i.due_date::text, i.owner_id::text, i.closed_date::text)), i.title, i.site_id, i.region_id, false FROM public.issues i WHERE i.id = p_id;
  ELSIF p_type = 'risk' THEN
    RETURN QUERY SELECT md5(concat_ws('|', r.status::text, r.target_date::text, r.next_review::text, r.probability::text, r.impact::text)), left(r.statement, 60), NULL::uuid, r.region_id, r.is_global FROM public.risks r WHERE r.id = p_id;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION x_follow(p_type text, p_id uuid, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); s public.sites%ROWTYPE; r public.register_records%ROWTYPE; regs int[]; mod text; w public.watches%ROWTYPE; made boolean := false; st record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_type = 'site' THEN
    SELECT * INTO s FROM public.sites WHERE id = p_id;
    regs := public.wf_actor_regions('sites', 'view');
    IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
    END IF;
    INSERT INTO public.watches (user_id, entity_type, entity_id, site_id, region_id) VALUES (actor, 'site', s.id, s.id, s.region_id)
      ON CONFLICT (user_id, entity_type, entity_id) DO NOTHING RETURNING * INTO w;
    made := FOUND;
  ELSIF p_type = 'register_record' THEN
    SELECT * INTO r FROM public.register_records WHERE id = p_id AND register_key = p_key;
    mod := public.reg_module(p_key);
    regs := CASE WHEN mod IS NULL THEN ARRAY[]::int[] ELSE public.wf_actor_regions(mod, 'view') END;
    IF NOT FOUND OR (regs IS NOT NULL AND (cardinality(regs) = 0 OR NOT (r.is_global OR r.region_id = ANY (regs)))) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
    END IF;
    INSERT INTO public.watches (user_id, entity_type, entity_id, site_id, register_key, region_id) VALUES (actor, 'register_record', r.entity_id, r.site_id, r.register_key, r.region_id)
      ON CONFLICT (user_id, entity_type, entity_id) DO NOTHING RETURNING * INTO w;
    made := FOUND;
  ELSIF p_type IN ('snag', 'issue', 'risk') THEN
    IF NOT public.follow_more_on(p_type) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Following this kind of item is not turned on.'));
    END IF;
    SELECT * INTO st FROM public.follow_more_state(p_type, p_id);
    mod := CASE WHEN p_type = 'risk' THEN public.reg_module('risks') ELSE 'sites' END;
    regs := CASE WHEN mod IS NULL THEN ARRAY[]::int[] ELSE public.wf_actor_regions(mod, 'view') END;
    IF st.snap IS NULL OR (regs IS NOT NULL AND (cardinality(regs) = 0 OR NOT (coalesce(st.is_global, false) OR st.region_id = ANY (regs)))) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist or is not visible to you.'));
    END IF;
    INSERT INTO public.watches (user_id, entity_type, entity_id, site_id, region_id, snap) VALUES (actor, p_type, p_id, st.site_id, st.region_id, st.snap)
      ON CONFLICT (user_id, entity_type, entity_id) DO NOTHING RETURNING * INTO w;
    made := FOUND;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a site, a register record, a snag, an issue or a risk can be followed.'));
  END IF;
  IF NOT made THEN
    SELECT * INTO w FROM public.watches WHERE user_id = actor AND entity_type = p_type AND entity_id = CASE WHEN p_type = 'register_record' THEN r.entity_id ELSE p_id END;
  ELSE
    INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, after, actor_id)
    VALUES ('follow', 'watch', w.id::text, w.site_id, w.region_id, jsonb_build_object('entity_type', w.entity_type, 'entity_id', w.entity_id, 'register_key', w.register_key), actor);
  END IF;
  RETURN jsonb_build_object('id', w.id, 'entity_type', w.entity_type, 'entity_id', w.entity_id, 'register_key', w.register_key, 'site_id', w.site_id, 'created_at', w.created_at);
END $$;

CREATE OR REPLACE FUNCTION x_unfollow(p_type text, p_id uuid, p_key text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); ent uuid; w public.watches%ROWTYPE;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_type IN ('site', 'snag', 'issue', 'risk') THEN ent := p_id;
  ELSIF p_type = 'register_record' THEN SELECT r.entity_id INTO ent FROM public.register_records r WHERE r.id = p_id AND r.register_key = p_key;
  ELSE PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a site, a register record, a snag, an issue or a risk can be followed.'));
  END IF;
  DELETE FROM public.watches WHERE user_id = actor AND entity_type = p_type AND entity_id = ent RETURNING * INTO w;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, actor_id)
  VALUES ('unfollow', 'watch', w.id::text, w.site_id, w.region_id, jsonb_build_object('entity_type', w.entity_type, 'entity_id', w.entity_id, 'register_key', w.register_key), actor);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION follow_change_alerts(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w record; st record; n integer := 0; mod text; old_regions text := coalesce(current_setting('app.region_ids', true), '');
BEGIN
  IF coalesce(((SELECT s.value -> 'sections' -> 'follow_more' FROM public.settings s WHERE s.key = 'ui.features') ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  PERFORM set_config('app.region_ids', '*', true);
  FOR w IN SELECT * FROM public.watches WHERE entity_type IN ('snag', 'issue', 'risk') ORDER BY id LOOP
    CONTINUE WHEN NOT public.follow_more_on(w.entity_type);
    SELECT * INTO st FROM public.follow_more_state(w.entity_type, w.entity_id);
    CONTINUE WHEN st.snap IS NULL;
    IF w.snap IS NULL THEN
      UPDATE public.watches SET snap = st.snap WHERE id = w.id;
    ELSIF w.snap <> st.snap THEN
      mod := CASE WHEN w.entity_type = 'risk' THEN public.reg_module('risks') ELSE 'sites' END;
      IF mod IS NOT NULL AND public.x_user_can_read(w.user_id, mod, st.region_id) THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id)
        VALUES (w.user_id, 'in_app', 'followed_change', 'A followed ' || w.entity_type || ' changed', st.label || ' (' || w.entity_type || ')',
                CASE WHEN st.site_id IS NOT NULL THEN '/sites/' || st.site_id::text ELSE '/risks' END || '#follow-' || w.entity_id::text || '-' || left(st.snap, 8), st.region_id);
        n := n + 1;
      END IF;
      UPDATE public.watches SET snap = st.snap WHERE id = w.id;
    END IF;
  END LOOP;
  PERFORM set_config('app.region_ids', old_regions, true);
  RETURN n;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION follow_more_on(text) OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION follow_more_state(text, uuid) OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION follow_change_alerts(timestamptz) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION follow_more_on(text), follow_more_state(text, uuid), follow_change_alerts(timestamptz) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION follow_more_on(text), follow_more_state(text, uuid), follow_change_alerts(timestamptz) TO pmis_definer';
END $$;

DO $$
DECLARE def text; anchor text := E'  -- a level nobody can act on:';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('follow_change_alerts' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the no_holder anchor (0529) was not found'; END IF;
    EXECUTE replace(def, anchor, E'  IF enabled THEN PERFORM public.follow_change_alerts(p_now); END IF;\n' || anchor);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('follow_more_applied', 'workflow', NULL, jsonb_build_object('types', 'snag, issue, risk', 'column', 'watches.snap', 'functions', 'x_follow and x_unfollow replaced in place, follow_change_alerts definer only'),
        'R6 Follow on more entities (migration 1571): off by default, notify only, no new grant, no trigger.');
