-- 3953_follow_task_document: LNK-3 Follow a task and a document (stacked on 1571, R6). Design = Instinct as tech lead.
--   Follow works for a task (task_instances) and a document (a site document slot, document_slots), like a snag, an issue or a risk. Off by default: the existing ui.features section `follow_more`
--   gains two keys, `task` and `document` (both true; the section's own `enabled` switch stays off until an administrator turns it on).
--   1. watches: the entity_type check gains 'task' and 'document'. No new table, no new column (the `snap` fingerprint of 1571 is reused), no new grant on watches.
--   2. follow_more_state, x_follow, x_unfollow and follow_change_alerts are replaced in place (same names, arguments, owners and grants). A task needs `view` on `sites` for its region; a document needs
--      `view` on `sites.documents` for its region. The fingerprint of a task is its state, due date, planned date, level and ball-in-court user; of a document, its status and expiry date.
--   3. Nothing else: no trigger, no new permission key, no role change. Following only sends notices and gives no access.
-- Mirror: apps/api/prisma/migrations/3953_follow_task_document/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.watches'::regclass AND conname = 'watches_entity_type_more') THEN
    ALTER TABLE public.watches DROP CONSTRAINT watches_entity_type_more;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.watches'::regclass AND conname = 'watches_entity_type_items') THEN
    ALTER TABLE public.watches ADD CONSTRAINT watches_entity_type_items CHECK (entity_type IN ('site', 'register_record', 'snag', 'issue', 'risk', 'task', 'document'));
  END IF;
END $$;

DO $$
DECLARE
  def text;
  seed_old text := '"follow_more": {"enabled": false, "snag": true, "issue": true, "risk": true}';
  seed_new text := '"follow_more": {"enabled": false, "snag": true, "issue": true, "risk": true, "task": true, "document": true}';
  keys_old text := '''enabled'', ''snag'', ''issue'', ''risk''';
  keys_new text := '''enabled'', ''snag'', ''issue'', ''risk'', ''task'', ''document''';
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"document": true' IN def) = 0 THEN
    IF position(seed_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no follow_more section to patch (1571)'; END IF;
    EXECUTE replace(def, seed_old, seed_new);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''document''' IN def) = 0 THEN
    IF position(keys_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no follow_more key list to patch (1571)'; END IF;
    EXECUTE replace(def, keys_old, keys_new);
  END IF;
  -- a value saved before this change has no task or document key; follow_more_on reads a missing key as true, so the switch `enabled` stays the only gate
END $$;

GRANT SELECT ON public.task_instances, public.task_definitions, public.document_slots, public.document_types TO pmis_definer;

-- the fingerprint and the label of a followed snag, issue or risk (null when the row is gone)
CREATE OR REPLACE FUNCTION follow_more_state(p_type text, p_id uuid) RETURNS TABLE (snap text, label text, site_id uuid, region_id integer, is_global boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_type = 'snag' THEN
    RETURN QUERY SELECT md5(concat_ws('|', s.status::text, s.target_date::text, s.ball_in_court_user_id::text, s.severity, s.version::text)), coalesce(s.title, left(s.description, 60)), s.site_id, s.region_id, false FROM public.snags s WHERE s.id = p_id;
  ELSIF p_type = 'issue' THEN
    RETURN QUERY SELECT md5(concat_ws('|', i.status::text, i.due_date::text, i.owner_id::text, i.closed_date::text)), i.title, i.site_id, i.region_id, false FROM public.issues i WHERE i.id = p_id;
  ELSIF p_type = 'task' THEN
    RETURN QUERY SELECT md5(concat_ws('|', t.state::text, t.due_date::text, t.planned_date::text, t.current_level::text, t.ball_in_court_user_id::text)), td.name_en, t.site_id, t.region_id, false
      FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id WHERE t.id = p_id;
  ELSIF p_type = 'document' THEN
    RETURN QUERY SELECT md5(concat_ws('|', d.status::text, d.valid_to::text)), dt.name_en || coalesce(' / ' || d.candidate_label, ''), d.site_id, d.region_id, false
      FROM public.document_slots d JOIN public.document_types dt ON dt.id = d.doc_type_id WHERE d.id = p_id;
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
  ELSIF p_type IN ('snag', 'issue', 'risk', 'task', 'document') THEN
    IF NOT public.follow_more_on(p_type) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Following this kind of item is not turned on.'));
    END IF;
    SELECT * INTO st FROM public.follow_more_state(p_type, p_id);
    mod := CASE WHEN p_type = 'risk' THEN public.reg_module('risks') WHEN p_type = 'document' THEN 'sites.documents' ELSE 'sites' END;
    regs := CASE WHEN mod IS NULL THEN ARRAY[]::int[] ELSE public.wf_actor_regions(mod, 'view') END;
    IF st.snap IS NULL OR (regs IS NOT NULL AND (cardinality(regs) = 0 OR NOT (coalesce(st.is_global, false) OR st.region_id = ANY (regs)))) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist or is not visible to you.'));
    END IF;
    INSERT INTO public.watches (user_id, entity_type, entity_id, site_id, region_id, snap) VALUES (actor, p_type, p_id, st.site_id, st.region_id, st.snap)
      ON CONFLICT (user_id, entity_type, entity_id) DO NOTHING RETURNING * INTO w;
    made := FOUND;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a site, a register record, a snag, an issue, a risk, a task or a document can be followed.'));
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
  IF p_type IN ('site', 'snag', 'issue', 'risk', 'task', 'document') THEN ent := p_id;
  ELSIF p_type = 'register_record' THEN SELECT r.entity_id INTO ent FROM public.register_records r WHERE r.id = p_id AND r.register_key = p_key;
  ELSE PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a site, a register record, a snag, an issue, a risk, a task or a document can be followed.'));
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
  FOR w IN SELECT * FROM public.watches WHERE entity_type IN ('snag', 'issue', 'risk', 'task', 'document') ORDER BY id LOOP
    CONTINUE WHEN NOT public.follow_more_on(w.entity_type);
    SELECT * INTO st FROM public.follow_more_state(w.entity_type, w.entity_id);
    CONTINUE WHEN st.snap IS NULL;
    IF w.snap IS NULL THEN
      UPDATE public.watches SET snap = st.snap WHERE id = w.id;
    ELSIF w.snap <> st.snap THEN
      mod := CASE WHEN w.entity_type = 'risk' THEN public.reg_module('risks') WHEN w.entity_type = 'document' THEN 'sites.documents' ELSE 'sites' END;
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
  EXECUTE 'ALTER FUNCTION follow_more_state(text, uuid) OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION follow_change_alerts(timestamptz) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION follow_more_state(text, uuid), follow_change_alerts(timestamptz) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION follow_more_state(text, uuid), follow_change_alerts(timestamptz) TO pmis_definer';
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('follow_task_document_applied', 'workflow', NULL, jsonb_build_object('types', 'task, document', 'functions', 'x_follow, x_unfollow, follow_more_state and follow_change_alerts replaced in place', 'settings', 'follow_more gains task and document'),
        'LNK-3 Follow a task and a document (migration 3953): off by default, notify only, no new table, no new grant on watches, no trigger.');
