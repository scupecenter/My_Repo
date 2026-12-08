-- 3954_comment_record_refs: LNK-2 Comment mentions beyond users. Design = Instinct as tech lead.
--   A comment can name a record as well as a person: a site, a task, a site document (slot), a snag, an issue or a risk. Off by default: ui.features section `comment_refs` {enabled}.
--   1. NEW TABLE public.comment_record_refs (comment_id, kind, entity_id, site_id, region_id, created_at), key (comment_id, kind, entity_id). Append-only in practice: written only by comment_refs_save
--      (the pmis_definer role; the backstop trigger refuses every other writer), deleted only with its comment (ON DELETE CASCADE). Row-level security on: a reader sees the row only when the comment is visible;
--      the target itself is checked again on every read, so a person who cannot read the target never sees it named.
--   2. NEW DOORS (all definer, owner pmis_definer): comment_refs_on(), comment_ref_target(text, uuid), comment_refs_save(uuid, jsonb), comment_refs_read(uuid[]).
--      Only the author of a comment can attach references to it. A target the author cannot read is dropped silently (like an unknown mention), so nothing says whether it exists.
--      Followers of a referenced item who can read both the item and the comment get ONE in-app notice `record_referenced`.
--   3. Data reset: the table follows its comment (cascaded, like comment_mentions); reset owner SELECT and DELETE. docs/ops/data-reset.md has the row.
--   No new permission key, no role change, no change to wf_add_comment or reg_add_comment.
-- Mirror: apps/api/prisma/migrations/3954_comment_record_refs/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.comment_record_refs (
  comment_id uuid NOT NULL REFERENCES public.comments (id) ON DELETE CASCADE ON UPDATE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('site', 'task', 'document', 'snag', 'issue', 'risk', 'record')),
  entity_id  uuid NOT NULL,
  site_id    uuid,
  region_id  integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT comment_record_refs_pkey PRIMARY KEY (comment_id, kind, entity_id)
);
CREATE INDEX comment_record_refs_target_idx ON public.comment_record_refs (kind, entity_id);

ALTER TABLE public.comment_record_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comment_record_refs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.comment_record_refs FOR SELECT USING (EXISTS (SELECT 1 FROM public.comments p WHERE p.id = comment_id));
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.comment_record_refs FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

GRANT SELECT, INSERT ON public.comment_record_refs TO pmis_definer;
GRANT SELECT ON public.sites, public.snags, public.issues, public.risks, public.task_instances, public.task_definitions, public.document_slots, public.document_types, public.watches, public.comments, public.settings TO pmis_definer;
GRANT INSERT ON public.notifications, public.audit_log TO pmis_definer;

-- is the feature on? (ui.features, section comment_refs, key enabled; absent means off)
CREATE OR REPLACE FUNCTION comment_refs_on() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT coalesce(((SELECT s.value -> 'sections' -> 'comment_refs' FROM public.settings s WHERE s.key = 'ui.features') ->> 'enabled')::boolean, false));
END $$;

-- the label, site, region, global flag and read module of one target (no row when it does not exist)
CREATE OR REPLACE FUNCTION comment_ref_target(p_kind text, p_id uuid) RETURNS TABLE (label text, site_id uuid, region_id integer, is_global boolean, module text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_kind = 'site' THEN
    RETURN QUERY SELECT s.site_code || ' ' || s.name, s.id, s.region_id, false, 'sites'::text FROM public.sites s WHERE s.id = p_id;
  ELSIF p_kind = 'task' THEN
    RETURN QUERY SELECT td.name_en, t.site_id, t.region_id, false, 'sites'::text FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id WHERE t.id = p_id;
  ELSIF p_kind = 'document' THEN
    RETURN QUERY SELECT dt.name_en || coalesce(' / ' || d.candidate_label, ''), d.site_id, d.region_id, false, 'sites.documents'::text
      FROM public.document_slots d JOIN public.document_types dt ON dt.id = d.doc_type_id WHERE d.id = p_id;
  ELSIF p_kind = 'snag' THEN
    RETURN QUERY SELECT coalesce(s.title, left(s.description, 60)), s.site_id, s.region_id, false, 'sites'::text FROM public.snags s WHERE s.id = p_id;
  ELSIF p_kind = 'issue' THEN
    RETURN QUERY SELECT i.title, i.site_id, i.region_id, false, 'sites'::text FROM public.issues i WHERE i.id = p_id;
  ELSIF p_kind = 'risk' THEN
    RETURN QUERY SELECT left(r.statement, 60), NULL::uuid, r.region_id, r.is_global, public.reg_module('risks') FROM public.risks r WHERE r.id = p_id;
  ELSIF p_kind = 'record' THEN
    -- a register record (its logical id): the version in force, else the latest; read through the register's own module
    RETURN QUERY SELECT coalesce(public.register_link_label(r, ARRAY['code', 'name']), left(r.entity_id::text, 8)), r.site_id, r.region_id, r.is_global, public.reg_module(r.register_key)
      FROM public.register_records r WHERE r.entity_id = p_id ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1;
  END IF;
END $$;

-- can this user read the target? (the module view right for its region; a global item needs any region)
CREATE OR REPLACE FUNCTION comment_ref_can_read(p_user uuid, p_module text, p_region integer, p_global boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_module IS NOT NULL AND public.x_user_can_read(p_user, p_module, CASE WHEN coalesce(p_global, false) THEN NULL ELSE p_region END)
$$;

-- attach references to a comment the caller wrote. p_refs is a JSON array of {kind, id}. Returns how many were stored.
CREATE OR REPLACE FUNCTION comment_refs_save(p_comment uuid, p_refs jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid; c public.comments%ROWTYPE; e jsonb; k text; i uuid; t record; n integer := 0; cmod text; w record; ins integer;
BEGIN
  actor := public.comment_visible(p_comment);
  IF NOT public.comment_refs_on() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Naming records in comments is not turned on.'));
  END IF;
  IF p_refs IS NULL OR jsonb_typeof(p_refs) <> 'array' OR jsonb_array_length(p_refs) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'refs is a list of at most 20 items.'));
  END IF;
  SELECT * INTO c FROM public.comments WHERE id = p_comment;
  IF c.author_id IS DISTINCT FROM actor THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the author of a comment can name records in it.'));
  END IF;
  cmod := CASE WHEN c.task_id IS NOT NULL THEN 'sites' ELSE (SELECT public.reg_module(r.register_key) FROM public.register_records r WHERE r.entity_id = c.entity_id LIMIT 1) END;
  FOR e IN SELECT * FROM jsonb_array_elements(p_refs) LOOP
    k := e ->> 'kind';
    BEGIN
      i := (e ->> 'id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      CONTINUE;
    END;
    CONTINUE WHEN k IS NULL OR k NOT IN ('site', 'task', 'document', 'snag', 'issue', 'risk', 'record');
    SELECT * INTO t FROM public.comment_ref_target(k, i);
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN NOT public.comment_ref_can_read(actor, t.module, t.region_id, t.is_global);
    INSERT INTO public.comment_record_refs (comment_id, kind, entity_id, site_id, region_id) VALUES (p_comment, k, i, t.site_id, t.region_id) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS ins = ROW_COUNT;
    CONTINUE WHEN ins = 0;
    n := n + 1;
    FOR w IN SELECT DISTINCT user_id FROM public.watches WHERE entity_type = k AND entity_id = i AND user_id <> actor LOOP
      IF cmod IS NOT NULL AND public.x_user_can_read(w.user_id, cmod, c.region_id) AND public.comment_ref_can_read(w.user_id, t.module, t.region_id, t.is_global) THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id)
        VALUES (w.user_id, 'in_app', 'record_referenced', 'A followed item was named in a comment', t.label || ' (' || k || ')',
                CASE WHEN k = 'record' THEN '/registers/' || (SELECT rr.register_key FROM public.register_records rr WHERE rr.entity_id = i ORDER BY rr.is_current DESC, rr.version_no DESC LIMIT 1) || '/records/' || i::text WHEN t.site_id IS NOT NULL THEN '/sites/' || t.site_id::text ELSE '/risks' END || '#comment-' || p_comment::text, t.region_id);
      END IF;
    END LOOP;
  END LOOP;
  IF n > 0 THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, after, actor_id)
    VALUES ('comment_refs_saved', 'comment', p_comment::text, NULL, c.region_id, jsonb_build_object('count', n), actor);
  END IF;
  RETURN n;
END $$;

-- the references of some comments, limited to the targets the caller can read now
CREATE OR REPLACE FUNCTION comment_refs_read(p_comments uuid[]) RETURNS TABLE (comment_id uuid, kind text, entity_id uuid, label text, site_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r record; t record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  FOR r IN SELECT x.comment_id AS cid, x.kind AS k, x.entity_id AS eid FROM public.comment_record_refs x WHERE x.comment_id = ANY (p_comments) ORDER BY x.created_at, x.entity_id LOOP
    SELECT * INTO t FROM public.comment_ref_target(r.k, r.eid);
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN NOT public.comment_ref_can_read(actor, t.module, t.region_id, t.is_global);
    comment_id := r.cid; kind := r.k; entity_id := r.eid; label := t.label; site_id := t.site_id;
    RETURN NEXT;
  END LOOP;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['comment_refs_on()', 'comment_ref_target(text,uuid)', 'comment_ref_can_read(uuid,text,integer,boolean)', 'comment_refs_save(uuid,jsonb)', 'comment_refs_read(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.comment_refs_on(), public.comment_refs_save(uuid, jsonb), public.comment_refs_read(uuid[]) TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.comment_record_refs FROM pmis_app;
    GRANT SELECT ON public.comment_record_refs TO pmis_app;
  END IF;
END $$;

-- ui.features: the section comment_refs {enabled}, off by default (same patch pattern as 1571)
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"comment_refs": {"enabled": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''comment_refs'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'comment_refs';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/comment_refs', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk <> 'enabled' THEN
          errs := errs || public.reg_err_item('/sections/comment_refs/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/comment_refs/' || kk, 'invalid', 'true or false.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"comment_refs"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/comment_refs' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- Data reset coverage (0152): the table follows its comment, like comment_mentions and comment_reactions. Patch the stored text idempotently (0361 pattern).
DO $$
DECLARE def text; plan_anchor text := '(''comment_reactions'',          ''mixed'', ''*'', ''(SELECT c.parts FROM pg_temp.reset_comment c WHERE c.id = t.comment_id)''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''comment_record_refs''' IN def) = 0 THEN
    IF position(plan_anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the comment_reactions row was not found'; END IF;
    def := replace(def, plan_anchor, plan_anchor || chr(10) || '    (''comment_record_refs'',        ''mixed'', ''*'', ''(SELECT c.parts FROM pg_temp.reset_comment c WHERE c.id = t.comment_id)''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''comment_record_refs''' IN def) = 0 THEN
    IF position('''comment_mentions'', ''comment_reactions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''comment_mentions'', ''comment_reactions'', ', '''comment_mentions'', ''comment_reactions'', ''comment_record_refs'', ');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, DELETE ON public.comment_record_refs TO pmis_reset_owner;
