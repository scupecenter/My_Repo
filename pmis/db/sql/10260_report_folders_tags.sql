-- 10260_report_folders_tags (combined proposal v2, C1-1 — "Folders and tags for reports", needs expansion).
-- Mirror: db/sql/10260_report_folders_tags.sql (kept byte-identical).
--
-- WHAT THIS CHANGES. Report library organisation on the report the system already has: a report is a saved view
-- of a register screen (docs/plans/specs/report-builder.md; table saved_views, migration 0065), so every link
-- below keys report_id to saved_views.id (ON DELETE CASCADE). Hierarchical folders (an unbounded tree), free
-- tags from one registry (no duplicates, no synonyms: one slug per tag), one folder per report and many tags
-- per report, folder/tag search and filtering in the library, tag merge and rename that apply to every report,
-- per-folder and per-tag report counts, recent and favourite reports, and suggested tags from the report's own
-- source. The data-source index and library table of R1-2 (not built yet) reuse these same report ids, so no
-- re-keying is needed when R1-2 lands.
--   Tables: report_folders (tree, parent_id), report_tags (slug registry), report_folder_assignments
--   (report -> one folder), report_tag_links (report -> many tags).
--   Reads: report_folders_json (flat folders with readable-report counts; the API nests them), report_tags_json (tags with
--   counts), report_library_json (reports filtered by folder / tag / text, with favourite flags),
--   report_tag_suggest (tags from the report's source register and from reports of the same screen).
--   Writes (all audited, reason required): report_folder_save (create / rename / move), report_folder_delete
--   (refuses a folder that still holds reports or child folders — move them first), report_tag_save,
--   report_tag_merge (two tags become one), report_tag_delete, report_assign_folder, report_assign_tags.
--   Gates: reading a folder or tag shows only the reports the caller may read (sv_can_read); managing
--   folders or tags needs the reports.manage_folders action (saved-view managers and System Admins — the
--   roles work binds the action name to roles). A report a caller may not read never appears in a count,
--   a list, a suggestion or a search hit.
--   Settings (seeded, off by default where noted): reports.library.suggest_tags (true: show suggested tags),
--   reports.library.show_counts (true: show per-folder and per-tag counts). No other settings change.
--   ADR 0016 section 7 listed folders and tags as rejected; the approved combined proposal v2 (Dec 12)
--   builds them, so the ADR text is amended separately — this migration does not rewrite the ADR.
-- Additive, SAFE TO REPEAT. No table, grant, role or permission change outside the four tables below.

CREATE TABLE IF NOT EXISTS report_folders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id   uuid REFERENCES report_folders (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  slug        text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  owner_id    uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_by  uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  UNIQUE NULLS NOT DISTINCT (parent_id, slug)
);
CREATE INDEX IF NOT EXISTS report_folders_parent ON report_folders (parent_id);
CREATE INDEX IF NOT EXISTS report_folders_owner ON report_folders (owner_id);

CREATE TABLE IF NOT EXISTS report_tags (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  created_by uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);

-- One folder per report (the link lives here, not on saved_views, so the saved-views functions stay untouched).
CREATE TABLE IF NOT EXISTS report_folder_assignments (
  report_id   uuid PRIMARY KEY REFERENCES saved_views (id) ON UPDATE CASCADE ON DELETE CASCADE,
  folder_id   uuid NOT NULL REFERENCES report_folders (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  assigned_by uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_folder_assignments_folder ON report_folder_assignments (folder_id);

CREATE TABLE IF NOT EXISTS report_tag_links (
  report_id uuid NOT NULL REFERENCES saved_views (id) ON UPDATE CASCADE ON DELETE CASCADE,
  tag_id    uuid NOT NULL REFERENCES report_tags (id) ON UPDATE CASCADE ON DELETE CASCADE,
  linked_by uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, tag_id)
);
CREATE INDEX IF NOT EXISTS report_tag_links_tag ON report_tag_links (tag_id);

ALTER TABLE report_folders ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
ALTER TABLE report_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_folder_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_tag_links ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON report_folders, report_tags, report_folder_assignments, report_tag_links TO pmis_definer;

-- A folder may never become its own ancestor: the tree has no depth limit, but it has no cycles.
CREATE OR REPLACE FUNCTION public.report_folder_no_cycle() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE cur uuid := NEW.parent_id; seen uuid[] := '{}'; n int := 0;
BEGIN
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id = NEW.id THEN RAISE EXCEPTION 'report folder: a folder cannot be its own parent' USING ERRCODE = 'check_violation'; END IF;
  WHILE cur IS NOT NULL LOOP
    IF cur = ANY (seen) THEN RAISE EXCEPTION 'report folder: the move would create a cycle' USING ERRCODE = 'check_violation'; END IF;
    seen := seen || cur; n := n + 1;
    IF n > 100 THEN RAISE EXCEPTION 'report folder: the folder tree is too deep to check' USING ERRCODE = 'check_violation'; END IF;
    SELECT parent_id INTO cur FROM public.report_folders WHERE id = cur;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS report_folder_no_cycle ON report_folders;
CREATE TRIGGER report_folder_no_cycle BEFORE INSERT OR UPDATE OF parent_id ON report_folders
  FOR EACH ROW EXECUTE FUNCTION public.report_folder_no_cycle();

-- The canonical slug of a folder or tag name: lower case, spaces and punctuation become one dash, no leading or trailing dash.
CREATE OR REPLACE FUNCTION public.report_slug(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT nullif(btrim(regexp_replace(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g')), '')
$$;

-- The manage gate of the library (action reports.manage_folders): saved-view managers and System Admins.
-- The roles work binds the action name to roles; the gate itself is one function so it changes in one place.
CREATE OR REPLACE FUNCTION public.report_can_manage_folders() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL AND (public.sv_is_manager() OR public.app_actor_is_system_admin())
$$;

-- The folders as a flat list (the API nests them into a tree and rolls the counts up). A folder is shown when
-- the caller manages the library, owns it, or can read at least one report in it or below it; report_count
-- counts only the reports the caller may read (sv_can_read), so a count never leaks a report the caller
-- may not read.
CREATE OR REPLACE FUNCTION public.report_folders_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH RECURSIVE below AS (
    SELECT id AS ancestor, id AS id FROM public.report_folders
    UNION ALL
    SELECT b.ancestor, f.id FROM public.report_folders f JOIN below b ON f.parent_id = b.id
  ), direct AS (
    SELECT a.folder_id, count(*) AS n FROM public.report_folder_assignments a JOIN public.saved_views v ON v.id = a.report_id
     WHERE public.sv_can_read(v.id, public.app_actor()) GROUP BY a.folder_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'parent_id', f.parent_id, 'name', f.name, 'slug', f.slug,
             'owner_id', f.owner_id, 'report_count', coalesce(d.n, 0), 'row_version', f.row_version) ORDER BY f.name), '[]'::jsonb)
    FROM public.report_folders f LEFT JOIN direct d ON d.folder_id = f.id
   WHERE public.report_can_manage_folders() OR f.owner_id = public.app_actor()
      OR EXISTS (SELECT 1 FROM below b JOIN direct d2 ON d2.folder_id = b.id WHERE b.ancestor = f.id)
$$;

-- Every tag with the number of reports the caller may read that carry it.
CREATE OR REPLACE FUNCTION public.report_tags_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'slug', t.slug, 'name', t.name,
             'report_count', (SELECT count(*) FROM public.report_tag_links l JOIN public.saved_views v ON v.id = l.report_id
                               WHERE l.tag_id = t.id AND public.sv_can_read(v.id, public.app_actor())),
             'row_version', t.row_version) ORDER BY t.name), '[]'::jsonb)
    FROM public.report_tags t
$$;

-- The library: the reports the caller may read, filtered by folder, tag and text (name, folder name, tag slug),
-- each with its folder, its tags and its update time. Favourite flags (the caller's home pins) are merged in
-- by the API, which reads home_pins() the same way the saved-views service does.
-- p_folder_id / p_tag_id NULL means no filter; p_q NULL or blank means no text filter.
CREATE OR REPLACE FUNCTION public.report_library_json(p_folder_id uuid, p_tag_id uuid, p_q text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('reports', coalesce(jsonb_agg(r.j ORDER BY r.updated_at DESC, r.name), '[]'::jsonb))
    FROM (
      SELECT jsonb_build_object('id', v.id, 'name', v.name, 'screen_key', v.screen_key,
               'folder', (SELECT jsonb_build_object('id', f.id, 'name', f.name, 'slug', f.slug)
                            FROM public.report_folder_assignments a JOIN public.report_folders f ON f.id = a.folder_id
                           WHERE a.report_id = v.id),
               'tags', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'slug', t.slug, 'name', t.name) ORDER BY t.name)
                                  FROM public.report_tag_links l JOIN public.report_tags t ON t.id = l.tag_id WHERE l.report_id = v.id), '[]'::jsonb),
               'updated_at', v.updated_at) AS j, v.updated_at, v.name
        FROM public.saved_views v
       WHERE v.is_active AND public.sv_can_read(v.id, public.app_actor())
         AND (p_folder_id IS NULL OR EXISTS (SELECT 1 FROM public.report_folder_assignments a WHERE a.report_id = v.id AND a.folder_id = p_folder_id))
         AND (p_tag_id IS NULL OR EXISTS (SELECT 1 FROM public.report_tag_links l WHERE l.report_id = v.id AND l.tag_id = p_tag_id))
         AND (nullif(btrim(coalesce(p_q, '')), '') IS NULL
              OR v.name ILIKE '%' || btrim(p_q) || '%'
              OR EXISTS (SELECT 1 FROM public.report_folder_assignments a JOIN public.report_folders f ON f.id = a.folder_id
                          WHERE a.report_id = v.id AND f.name ILIKE '%' || btrim(p_q) || '%')
              OR EXISTS (SELECT 1 FROM public.report_tag_links l JOIN public.report_tags t ON t.id = l.tag_id
                          WHERE l.report_id = v.id AND (t.name ILIKE '%' || btrim(p_q) || '%' OR t.slug ILIKE '%' || btrim(p_q) || '%')))
       LIMIT 500) r
$$;

-- Tag suggestions for one report: the tags already used on reports of the same screen (most used first), plus
-- the register key of the report's own screen when no tag carries it yet. Only tags the caller may see are
-- suggested (a suggestion never names a report the caller may not read).
CREATE OR REPLACE FUNCTION public.report_tag_suggest(p_report_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT public.sv_can_read(p_report_id, public.app_actor()) THEN '[]'::jsonb ELSE
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'slug', t.slug, 'name', t.name, 'used_by', c.n) ORDER BY c.n DESC, t.name)
      FROM (SELECT l.tag_id, count(*) AS n FROM public.report_tag_links l JOIN public.saved_views v ON v.id = l.report_id
             WHERE v.screen_key = (SELECT screen_key FROM public.saved_views WHERE id = p_report_id)
               AND public.sv_can_read(v.id, public.app_actor()) GROUP BY l.tag_id) c
      JOIN public.report_tags t ON t.id = c.tag_id), '[]'::jsonb) END
$$;

-- Creates or renames / moves a folder (manage gate, reason, If-Match on row_version for an existing folder).
-- p_id NULL creates; p_parent_id NULL puts the folder at the root. Audited.
CREATE OR REPLACE FUNCTION public.report_folder_save(p_id uuid, p_parent_id uuid, p_name text, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s text; f public.report_folders%ROWTYPE; before jsonb;
BEGIN
  IF NOT public.report_can_manage_folders() THEN RAISE EXCEPTION 'report library: managing folders needs reports.manage_folders' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  s := public.report_slug(p_name);
  IF s IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'required', 'message', 'A folder needs a name.')))); END IF;
  IF p_parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.report_folders WHERE id = p_parent_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The parent folder does not exist.')); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.report_folders (parent_id, name, slug, owner_id, created_by, updated_by)
      VALUES (p_parent_id, btrim(p_name), s, a, a, a) RETURNING * INTO f;
    PERFORM public.log_audit_write('report_folder_saved', 'report_folder', f.id::text, NULL,
      jsonb_build_object('parent_id', p_parent_id, 'name', btrim(p_name), 'slug', s), btrim(p_reason));
  ELSE
    SELECT * INTO f FROM public.report_folders WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The folder does not exist.')); END IF;
    IF p_version IS NOT NULL AND p_version <> f.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := jsonb_build_object('parent_id', f.parent_id, 'name', f.name, 'slug', f.slug);
    UPDATE public.report_folders SET parent_id = p_parent_id, name = btrim(p_name), slug = s, updated_at = now(), updated_by = a,
      row_version = row_version + 1 WHERE id = p_id RETURNING * INTO f;
    PERFORM public.log_audit_write('report_folder_saved', 'report_folder', f.id::text, before,
      jsonb_build_object('parent_id', p_parent_id, 'name', btrim(p_name), 'slug', s), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', f.id, 'parent_id', f.parent_id, 'name', f.name, 'slug', f.slug, 'row_version', f.row_version);
EXCEPTION WHEN unique_violation THEN
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'duplicate', 'message', 'A folder with this name already exists here.'))));
END $$;

-- Deletes a folder (manage gate, reason, audited). Refuses a folder that still holds reports or child folders:
-- move them first; a delete never orphans a report.
CREATE OR REPLACE FUNCTION public.report_folder_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); f public.report_folders%ROWTYPE; n int;
BEGIN
  IF NOT public.report_can_manage_folders() THEN RAISE EXCEPTION 'report library: managing folders needs reports.manage_folders' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO f FROM public.report_folders WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The folder does not exist.')); END IF;
  SELECT count(*) INTO n FROM public.report_folder_assignments WHERE folder_id = p_id;
  IF n > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/folder', 'code', 'not_empty', 'message', format('The folder still holds %s report(s). Move them first.', n))))); END IF;
  IF EXISTS (SELECT 1 FROM public.report_folders WHERE parent_id = p_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/folder', 'code', 'not_empty', 'message', 'The folder still has subfolders. Move them first.')))); END IF;
  DELETE FROM public.report_folders WHERE id = p_id;
  PERFORM public.log_audit_write('report_folder_deleted', 'report_folder', p_id::text,
    jsonb_build_object('parent_id', f.parent_id, 'name', f.name, 'slug', f.slug), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END $$;

-- Creates or renames a tag (manage gate, reason, audited). A rename applies to every report carrying the tag,
-- because reports link to the tag row, not to its name.
CREATE OR REPLACE FUNCTION public.report_tag_save(p_id uuid, p_name text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s text; t public.report_tags%ROWTYPE; before jsonb;
BEGIN
  IF NOT public.report_can_manage_folders() THEN RAISE EXCEPTION 'report library: managing tags needs reports.manage_folders' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  s := public.report_slug(p_name);
  IF s IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'required', 'message', 'A tag needs a name.')))); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.report_tags (slug, name, created_by, updated_by) VALUES (s, btrim(p_name), a, a)
      ON CONFLICT (slug) DO NOTHING RETURNING * INTO t;
    IF NOT FOUND THEN SELECT * INTO t FROM public.report_tags WHERE slug = s; END IF;
    PERFORM public.log_audit_write('report_tag_saved', 'report_tag', t.id::text, NULL,
      jsonb_build_object('slug', s, 'name', btrim(p_name)), btrim(p_reason));
  ELSE
    SELECT * INTO t FROM public.report_tags WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The tag does not exist.')); END IF;
    before := jsonb_build_object('slug', t.slug, 'name', t.name);
    UPDATE public.report_tags SET slug = s, name = btrim(p_name), updated_at = now(), updated_by = a,
      row_version = row_version + 1 WHERE id = p_id RETURNING * INTO t;
    PERFORM public.log_audit_write('report_tag_saved', 'report_tag', t.id::text, before,
      jsonb_build_object('slug', s, 'name', btrim(p_name)), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', t.id, 'slug', t.slug, 'name', t.name, 'row_version', t.row_version);
EXCEPTION WHEN unique_violation THEN
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'duplicate', 'message', 'A tag with this name already exists.'))));
END $$;

-- Merges two tags into one (manage gate, reason, audited): every report carrying the dropped tag carries the
-- kept tag instead, then the dropped tag is deleted. The two tags must differ.
CREATE OR REPLACE FUNCTION public.report_tag_merge(p_keep_id uuid, p_drop_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n int;
BEGIN
  IF NOT public.report_can_manage_folders() THEN RAISE EXCEPTION 'report library: managing tags needs reports.manage_folders' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_keep_id = p_drop_id THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/drop_id', 'code', 'invalid', 'message', 'Keep and drop must be different tags.')))); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.report_tags WHERE id = p_keep_id) OR NOT EXISTS (SELECT 1 FROM public.report_tags WHERE id = p_drop_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'One of the tags does not exist.')); END IF;
  -- Reports that already carry the kept tag drop the dropped tag (otherwise the move would collide on the key);
  -- the rest are re-pointed to the kept tag.
  DELETE FROM public.report_tag_links WHERE tag_id = p_drop_id
    AND report_id IN (SELECT report_id FROM public.report_tag_links WHERE tag_id = p_keep_id);
  UPDATE public.report_tag_links SET tag_id = p_keep_id, linked_by = a, linked_at = now() WHERE tag_id = p_drop_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.report_tags WHERE id = p_drop_id;
  PERFORM public.log_audit_write('report_tag_merged', 'report_tag', p_keep_id::text,
    jsonb_build_object('dropped_tag_id', p_drop_id), jsonb_build_object('moved_links', n), btrim(p_reason));
  RETURN jsonb_build_object('id', p_keep_id, 'merged_links', n, 'dropped_tag_id', p_drop_id);
END $$;

-- Deletes a tag (manage gate, reason, audited). The links to reports go with it; no report is touched otherwise.
CREATE OR REPLACE FUNCTION public.report_tag_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.report_tags%ROWTYPE;
BEGIN
  IF NOT public.report_can_manage_folders() THEN RAISE EXCEPTION 'report library: managing tags needs reports.manage_folders' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.report_tags WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The tag does not exist.')); END IF;
  DELETE FROM public.report_tags WHERE id = p_id;
  PERFORM public.log_audit_write('report_tag_deleted', 'report_tag', p_id::text,
    jsonb_build_object('slug', t.slug, 'name', t.name), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END $$;

-- Puts a report in a folder (p_folder_id NULL removes it). The caller must read the report and either own it
-- or manage the library; audited.
CREATE OR REPLACE FUNCTION public.report_assign_folder(p_report_id uuid, p_folder_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v public.saved_views%ROWTYPE; old uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.saved_views WHERE id = p_report_id;
  IF NOT FOUND OR NOT public.sv_can_read(p_report_id, a) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The report does not exist.')); END IF;
  IF v.owner_id <> a AND NOT public.report_can_manage_folders() THEN
    RAISE EXCEPTION 'report library: only the owner or a library manager moves a report' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_folder_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.report_folders WHERE id = p_folder_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The folder does not exist.')); END IF;
  SELECT folder_id INTO old FROM public.report_folder_assignments WHERE report_id = p_report_id;
  IF p_folder_id IS NULL THEN
    DELETE FROM public.report_folder_assignments WHERE report_id = p_report_id;
  ELSE
    INSERT INTO public.report_folder_assignments (report_id, folder_id, assigned_by) VALUES (p_report_id, p_folder_id, a)
      ON CONFLICT (report_id) DO UPDATE SET folder_id = EXCLUDED.folder_id, assigned_by = a, assigned_at = now();
  END IF;
  PERFORM public.log_audit_write('report_folder_assigned', 'report', p_report_id::text,
    jsonb_build_object('folder_id', old), jsonb_build_object('folder_id', p_folder_id), btrim(p_reason));
  RETURN jsonb_build_object('report_id', p_report_id, 'folder_id', p_folder_id);
END $$;

-- Sets the tags of a report, replacing all of them (p_tag_ids NULL or empty clears them). The caller must read
-- the report and either own it or manage the library; unknown tag ids are refused; audited.
CREATE OR REPLACE FUNCTION public.report_assign_tags(p_report_id uuid, p_tag_ids uuid[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v public.saved_views%ROWTYPE; old uuid[]; tid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.saved_views WHERE id = p_report_id;
  IF NOT FOUND OR NOT public.sv_can_read(p_report_id, a) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The report does not exist.')); END IF;
  IF v.owner_id <> a AND NOT public.report_can_manage_folders() THEN
    RAISE EXCEPTION 'report library: only the owner or a library manager tags a report' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(cardinality(p_tag_ids), 0) > 50 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/tag_ids', 'code', 'invalid_length', 'message', 'At most 50 tags on a report.')))); END IF;
  FOREACH tid IN ARRAY coalesce(p_tag_ids, '{}') LOOP
    IF NOT EXISTS (SELECT 1 FROM public.report_tags WHERE id = tid) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'One of the tags does not exist.')); END IF;
  END LOOP;
  SELECT coalesce(array_agg(tag_id ORDER BY tag_id), '{}') INTO old FROM public.report_tag_links WHERE report_id = p_report_id;
  DELETE FROM public.report_tag_links WHERE report_id = p_report_id;
  INSERT INTO public.report_tag_links (report_id, tag_id, linked_by)
    SELECT p_report_id, tid, a FROM unnest(coalesce(p_tag_ids, '{}')) AS tid ON CONFLICT DO NOTHING;
  PERFORM public.log_audit_write('report_tags_assigned', 'report', p_report_id::text,
    jsonb_build_object('tag_ids', old), jsonb_build_object('tag_ids', coalesce(p_tag_ids, '{}')), btrim(p_reason));
  RETURN jsonb_build_object('report_id', p_report_id, 'tag_ids', coalesce(p_tag_ids, '{}'));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_slug(text)', 'report_can_manage_folders()', 'report_folders_json()', 'report_tags_json()',
                           'report_library_json(uuid,uuid,text)', 'report_tag_suggest(uuid)',
                           'report_folder_save(uuid,uuid,text,integer,text)', 'report_folder_delete(uuid,text)',
                           'report_tag_save(uuid,text,text)', 'report_tag_merge(uuid,uuid,text)', 'report_tag_delete(uuid,text)',
                           'report_assign_folder(uuid,uuid,text)', 'report_assign_tags(uuid,uuid[],text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Library settings (Settings > Data > Reports): suggested tags and per-folder/tag counts, both on by default.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('reports.library.suggest_tags', 'true'::jsonb, 'Report library (10260): show suggested tags for a report.', now()),
  ('reports.library.show_counts', 'true'::jsonb, 'Report library (10260): show per-folder and per-tag report counts.', now())
ON CONFLICT (key) DO NOTHING;

-- Data reset coverage (0152): library organisation is configuration tied to reports (which are never deleted by
-- a reset except through their own rules), so KEEP, next to saved_views (the reports themselves).
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_folders''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: saved_views anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''report_folders'', ''report_tags'', ''report_folder_assignments'', ''report_tag_links''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.report_folders, public.report_tags, public.report_folder_assignments, public.report_tag_links TO pmis_reset_owner;
