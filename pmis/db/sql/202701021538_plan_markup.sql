-- 9596 (plan markup PM-1, contract 0.15.9596): pins and simple drawing on site plans. A plan sheet is a PDF or image file of a site
-- (bytes in the object store like snag photos, one current file per sheet); a pin sits on a spot of the sheet and links an existing QC
-- snag (snags are not duplicated: the pin only references the snag record); a markup is a simple drawing (freehand, arrow, rectangle,
-- ellipse) with no link. Default OFF: the guarded ui.features setting gains the section "plan_markup" {enabled} seeded false, patched
-- in place and idempotently like 1076, so every section added by other migrations stays. Hide, never delete: sheets, pins and markups
-- are archived, not removed. Rows follow the region rules of the site (view for reads, edit for writes). No permission is added or
-- widened. Mirror: apps/api/prisma/migrations/202701021538_plan_markup/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE plan_sheets (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id      UUID NOT NULL REFERENCES sites(id),
  region_id    INTEGER NOT NULL REFERENCES regions(id),
  title        TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  page_count   INTEGER NOT NULL DEFAULT 1 CHECK (page_count BETWEEN 1 AND 200),
  storage_key  TEXT NOT NULL UNIQUE,
  mime_type    TEXT NOT NULL,
  ext          TEXT NOT NULL CHECK (char_length(ext) BETWEEN 1 AND 10),
  size_bytes   BIGINT NOT NULL CHECK (size_bytes > 0),
  sha256       TEXT NOT NULL CHECK (char_length(sha256) = 64),
  uploaded_by  UUID,
  created_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  archived_at  TIMESTAMPTZ(6),
  archived_by  UUID,
  archive_reason TEXT
);
CREATE INDEX plan_sheets_site_idx ON plan_sheets (site_id) WHERE archived_at IS NULL;
COMMENT ON TABLE plan_sheets IS 'PM-1: one plan file (PDF or image) of a site. Written only by pm_plan_create and pm_plan_archive. Archived rows stay.';

CREATE TABLE plan_pins (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_id    UUID NOT NULL REFERENCES plan_sheets(id),
  snag_id     UUID NOT NULL REFERENCES snags(id),
  page_no     INTEGER NOT NULL DEFAULT 1,
  x           NUMERIC(8,6) NOT NULL CHECK (x >= 0 AND x <= 1),
  y           NUMERIC(8,6) NOT NULL CHECK (y >= 0 AND y <= 1),
  note        TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  created_by  UUID,
  created_at  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ(6),
  archived_by UUID
);
CREATE INDEX plan_pins_sheet_idx ON plan_pins (sheet_id) WHERE archived_at IS NULL;
CREATE INDEX plan_pins_snag_idx ON plan_pins (snag_id) WHERE archived_at IS NULL;
COMMENT ON TABLE plan_pins IS 'PM-1: a spot on a plan sheet linked to an existing QC snag. Written only by pm_pin_set, pm_pin_move and pm_pin_remove.';

CREATE TABLE plan_markups (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_id    UUID NOT NULL REFERENCES plan_sheets(id),
  page_no     INTEGER NOT NULL DEFAULT 1,
  kind        TEXT NOT NULL CHECK (kind IN ('freehand', 'arrow', 'rect', 'ellipse')),
  points      JSONB NOT NULL,
  color       TEXT NOT NULL DEFAULT '#e11d48' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  created_by  UUID,
  created_at  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ(6),
  archived_by UUID
);
CREATE INDEX plan_markups_sheet_idx ON plan_markups (sheet_id) WHERE archived_at IS NULL;
COMMENT ON TABLE plan_markups IS 'PM-1: a simple drawing on a plan sheet (no record link). Written only by pm_markup_add and pm_markup_remove.';

-- Region rules per table: RLS enabled and forced, one policy per command (the 0003 pattern; its helper _rls_apply is dropped at the end of 0003, so the policies are written out here).
DO $$
DECLARE
  t text; rd text; wr text;
  child_read CONSTANT text := 'EXISTS (SELECT 1 FROM plan_sheets p WHERE p.id = sheet_id)';
  child_write CONSTANT text := 'EXISTS (SELECT 1 FROM plan_sheets p WHERE p.id = sheet_id AND app_region_check(p.region_id))';
BEGIN
  FOREACH t IN ARRAY ARRAY['plan_sheets', 'plan_pins', 'plan_markups'] LOOP
    IF t = 'plan_sheets' THEN rd := 'app_region_check(region_id)'; wr := rd; ELSE rd := child_read; wr := child_write; END IF;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_delete ON %I', t);
    EXECUTE format('CREATE POLICY rls_select ON %I FOR SELECT TO sham_app, pmis_app
  USING (%s)', t, rd);
    EXECUTE format('CREATE POLICY rls_insert ON %I FOR INSERT TO sham_app, pmis_app
  WITH CHECK (%s)', t, wr);
    EXECUTE format('CREATE POLICY rls_update ON %I FOR UPDATE TO sham_app, pmis_app
  USING (%s) WITH CHECK (%s)', t, wr, wr);
    EXECUTE format('CREATE POLICY rls_delete ON %I FOR DELETE TO sham_app, pmis_app
  USING (%s)', t, wr);
  END LOOP;
END $$;

-- The switch: reads and writes refuse while the plan_markup section of ui.features is disabled (seeded off).
CREATE OR REPLACE FUNCTION pm_enabled() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((public.ui_features_json() #>> '{sections,plan_markup,enabled}')::boolean, false);
END $$;

-- Sheets of a site, newest first, each with its pin and markup counts.
CREATE OR REPLACE FUNCTION pm_plans_list(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT s.id, s.region_id INTO r FROM public.sites s WHERE s.id = p_site;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such site.')); END IF;
  PERFORM public.wf_require_grant(r.region_id, 'view');
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
        'id', sh.id, 'title', sh.title, 'page_count', sh.page_count, 'mime_type', sh.mime_type, 'ext', sh.ext,
        'size_bytes', sh.size_bytes, 'uploaded_by', public.wfe_user_ref(sh.uploaded_by), 'created_at', sh.created_at,
        'pin_count', (SELECT count(*) FROM public.plan_pins pp WHERE pp.sheet_id = sh.id AND pp.archived_at IS NULL),
        'markup_count', (SELECT count(*) FROM public.plan_markups mm WHERE mm.sheet_id = sh.id AND mm.archived_at IS NULL))
      ORDER BY sh.created_at DESC)
    FROM public.plan_sheets sh WHERE sh.site_id = p_site AND sh.archived_at IS NULL), '[]'::jsonb));
END $$;

-- Registers a sheet after the API has sniffed the bytes, stored them and computed the hash (the snag-photo pattern).
-- p_file: {storage_key, mime_type, ext, size_bytes, sha256, page_count}.
CREATE OR REPLACE FUNCTION pm_plan_create(p_site uuid, p_title text, p_file jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r record; nid uuid; errs jsonb := '[]'::jsonb; mime text; pages integer;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT s.id, s.region_id INTO r FROM public.sites s WHERE s.id = p_site;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such site.')); END IF;
  PERFORM public.wf_require_grant(r.region_id, 'edit');
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 200 THEN errs := errs || public.reg_err_item('/title', 'invalid', 'A title of 1 to 200 characters.'); END IF;
  IF p_file IS NULL OR jsonb_typeof(p_file) <> 'object' THEN errs := errs || public.reg_err_item('/file', 'required', 'The stored file.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  mime := p_file ->> 'mime_type';
  pages := coalesce((p_file ->> 'page_count')::integer, 1);
  IF mime NOT IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp') THEN
    errs := errs || public.reg_err_item('/file/mime_type', 'invalid', 'A PDF or a PNG, JPEG or WebP image.'); END IF;
  IF pages NOT BETWEEN 1 AND 200 THEN errs := errs || public.reg_err_item('/file/page_count', 'invalid', '1 to 200 pages.'); END IF;
  IF char_length(coalesce(p_file ->> 'storage_key', '')) < 1 OR char_length(coalesce(p_file ->> 'sha256', '')) <> 64
     OR coalesce((p_file ->> 'size_bytes')::bigint, 0) <= 0 THEN
    errs := errs || public.reg_err_item('/file', 'invalid', 'storage_key, sha256 and size_bytes of the stored file.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.plan_sheets (site_id, region_id, title, page_count, storage_key, mime_type, ext, size_bytes, sha256, uploaded_by)
  VALUES (p_site, r.region_id, btrim(p_title), pages, p_file ->> 'storage_key', mime, left(coalesce(p_file ->> 'ext', ''), 10),
          (p_file ->> 'size_bytes')::bigint, p_file ->> 'sha256', actor)
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('plan_markup.sheet_add', 'plan_sheets', nid::text, NULL,
    jsonb_build_object('site_id', p_site, 'title', btrim(p_title), 'page_count', pages, 'mime_type', mime), btrim(p_reason));
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION pm_plan_archive(p_sheet uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); sh record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT * INTO sh FROM public.plan_sheets WHERE id = p_sheet;
  IF sh.id IS NULL OR sh.archived_at IS NOT NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such plan sheet.')); END IF;
  PERFORM public.wf_require_grant(sh.region_id, 'edit');
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'Why the sheet is archived.'))); END IF;
  UPDATE public.plan_sheets SET archived_at = now(), archived_by = actor, archive_reason = btrim(p_reason) WHERE id = p_sheet;
  PERFORM public.log_audit_write('plan_markup.sheet_archive', 'plan_sheets', p_sheet::text, to_jsonb(sh), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_sheet, 'archived', true);
END $$;

-- One sheet with its pins (joined to the snag code and state) and its markups: everything the viewer draws in one read.
CREATE OR REPLACE FUNCTION pm_plan_get(p_sheet uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); sh record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT * INTO sh FROM public.plan_sheets WHERE id = p_sheet AND archived_at IS NULL;
  IF sh.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such plan sheet.')); END IF;
  PERFORM public.wf_require_grant(sh.region_id, 'view');
  RETURN jsonb_build_object(
    'sheet', jsonb_build_object('id', sh.id, 'site_id', sh.site_id, 'title', sh.title, 'page_count', sh.page_count,
      'mime_type', sh.mime_type, 'ext', sh.ext, 'size_bytes', sh.size_bytes,
      'uploaded_by', public.wfe_user_ref(sh.uploaded_by), 'created_at', sh.created_at),
    'pins', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', pp.id, 'snag_id', pp.snag_id, 'snag_title', sn.title, 'snag_status', sn.status, 'snag_severity', sn.severity,
          'page_no', pp.page_no, 'x', pp.x, 'y', pp.y, 'note', pp.note,
          'created_by', public.wfe_user_ref(pp.created_by), 'created_at', pp.created_at) ORDER BY pp.created_at)
      FROM public.plan_pins pp JOIN public.snags sn ON sn.id = pp.snag_id
      WHERE pp.sheet_id = p_sheet AND pp.archived_at IS NULL), '[]'::jsonb),
    'markups', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', mm.id, 'page_no', mm.page_no, 'kind', mm.kind, 'points', mm.points, 'color', mm.color,
          'created_by', public.wfe_user_ref(mm.created_by), 'created_at', mm.created_at) ORDER BY mm.created_at)
      FROM public.plan_markups mm WHERE mm.sheet_id = p_sheet AND mm.archived_at IS NULL), '[]'::jsonb));
END $$;

-- Places a pin: a spot on the sheet linked to an existing snag of the same site.
CREATE OR REPLACE FUNCTION pm_pin_set(p_sheet uuid, p_snag uuid, p_x numeric, p_y numeric, p_page integer, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); sh record; sn record; nid uuid; errs jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT * INTO sh FROM public.plan_sheets WHERE id = p_sheet AND archived_at IS NULL;
  IF sh.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such plan sheet.')); END IF;
  PERFORM public.wf_require_grant(sh.region_id, 'edit');
  SELECT * INTO sn FROM public.snags WHERE id = p_snag;
  IF sn.id IS NULL OR sn.site_id <> sh.site_id THEN errs := errs || public.reg_err_item('/snag_id', 'invalid', 'A snag of the same site.'); END IF;
  IF p_x IS NULL OR p_x < 0 OR p_x > 1 THEN errs := errs || public.reg_err_item('/x', 'invalid', 'Between 0 and 1.'); END IF;
  IF p_y IS NULL OR p_y < 0 OR p_y > 1 THEN errs := errs || public.reg_err_item('/y', 'invalid', 'Between 0 and 1.'); END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND sh.page_count THEN errs := errs || public.reg_err_item('/page_no', 'invalid', 'A page of the sheet.'); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 500 THEN errs := errs || public.reg_err_item('/note', 'invalid', 'Up to 500 characters.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.plan_pins (sheet_id, snag_id, page_no, x, y, note, created_by)
  VALUES (p_sheet, p_snag, coalesce(p_page, 1), p_x, p_y, nullif(btrim(coalesce(p_note, '')), ''), actor)
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('plan_markup.pin_set', 'plan_pins', nid::text, NULL,
    jsonb_build_object('sheet_id', p_sheet, 'snag_id', p_snag, 'page_no', coalesce(p_page, 1), 'x', p_x, 'y', p_y), btrim(p_reason));
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION pm_pin_move(p_pin uuid, p_x numeric, p_y numeric, p_page integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); pp record; sh record; errs jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT * INTO pp FROM public.plan_pins WHERE id = p_pin AND archived_at IS NULL;
  IF pp.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such pin.')); END IF;
  SELECT * INTO sh FROM public.plan_sheets WHERE id = pp.sheet_id;
  PERFORM public.wf_require_grant(sh.region_id, 'edit');
  IF p_x IS NULL OR p_x < 0 OR p_x > 1 THEN errs := errs || public.reg_err_item('/x', 'invalid', 'Between 0 and 1.'); END IF;
  IF p_y IS NULL OR p_y < 0 OR p_y > 1 THEN errs := errs || public.reg_err_item('/y', 'invalid', 'Between 0 and 1.'); END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND sh.page_count THEN errs := errs || public.reg_err_item('/page_no', 'invalid', 'A page of the sheet.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  UPDATE public.plan_pins SET x = p_x, y = p_y, page_no = p_page WHERE id = p_pin;
  PERFORM public.log_audit_write('plan_markup.pin_move', 'plan_pins', p_pin::text, to_jsonb(pp),
    jsonb_build_object('x', p_x, 'y', p_y, 'page_no', p_page), btrim(p_reason));
  RETURN jsonb_build_object('id', p_pin);
END $$;

CREATE OR REPLACE FUNCTION pm_pin_remove(p_pin uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); pp record; sh record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT * INTO pp FROM public.plan_pins WHERE id = p_pin AND archived_at IS NULL;
  IF pp.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such pin.')); END IF;
  SELECT * INTO sh FROM public.plan_sheets WHERE id = pp.sheet_id;
  PERFORM public.wf_require_grant(sh.region_id, 'edit');
  UPDATE public.plan_pins SET archived_at = now(), archived_by = actor WHERE id = p_pin;
  PERFORM public.log_audit_write('plan_markup.pin_remove', 'plan_pins', p_pin::text, to_jsonb(pp), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_pin, 'archived', true);
END $$;

-- Adds a drawing. p_points: a list of {x, y} spots in 0-1 coordinates (2 to 500; a rectangle or ellipse or arrow takes exactly 2).
CREATE OR REPLACE FUNCTION pm_markup_add(p_sheet uuid, p_kind text, p_points jsonb, p_color text, p_page integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); sh record; nid uuid; errs jsonb := '[]'::jsonb; n integer; pt jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT * INTO sh FROM public.plan_sheets WHERE id = p_sheet AND archived_at IS NULL;
  IF sh.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such plan sheet.')); END IF;
  PERFORM public.wf_require_grant(sh.region_id, 'edit');
  IF p_kind IS NULL OR p_kind NOT IN ('freehand', 'arrow', 'rect', 'ellipse') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'freehand, arrow, rect or ellipse.'); END IF;
  IF p_points IS NULL OR jsonb_typeof(p_points) <> 'array' THEN errs := errs || public.reg_err_item('/points', 'invalid', 'A list of spots.');
  ELSE
    n := jsonb_array_length(p_points);
    IF (p_kind = 'freehand' AND n NOT BETWEEN 2 AND 500) OR (p_kind <> 'freehand' AND n <> 2) THEN
      errs := errs || public.reg_err_item('/points', 'invalid', 'A freehand takes 2 to 500 spots; an arrow, rectangle or ellipse takes exactly 2.'); END IF;
    FOR pt IN SELECT x FROM jsonb_array_elements(p_points) AS x LOOP
      IF jsonb_typeof(pt) <> 'object'
         OR (pt ->> 'x')::numeric < 0 OR (pt ->> 'x')::numeric > 1
         OR (pt ->> 'y')::numeric < 0 OR (pt ->> 'y')::numeric > 1 THEN
        errs := errs || public.reg_err_item('/points', 'invalid', 'Every spot is {x, y} between 0 and 1.'); EXIT; END IF;
    END LOOP;
  END IF;
  IF p_color IS NOT NULL AND p_color !~ '^#[0-9a-fA-F]{6}$' THEN errs := errs || public.reg_err_item('/color', 'invalid', 'A #rrggbb color.'); END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND sh.page_count THEN errs := errs || public.reg_err_item('/page_no', 'invalid', 'A page of the sheet.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.plan_markups (sheet_id, page_no, kind, points, color, created_by)
  VALUES (p_sheet, coalesce(p_page, 1), p_kind, p_points, coalesce(p_color, '#e11d48'), actor)
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('plan_markup.markup_add', 'plan_markups', nid::text, NULL,
    jsonb_build_object('sheet_id', p_sheet, 'kind', p_kind, 'page_no', coalesce(p_page, 1)), btrim(p_reason));
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION pm_markup_remove(p_markup uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); mm record; sh record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plans: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pm_enabled() THEN PERFORM public.wf_err('feature_disabled', jsonb_build_object('detail', 'Plan markup is off. A System Admin turns it on in Settings.')); END IF;
  SELECT * INTO mm FROM public.plan_markups WHERE id = p_markup AND archived_at IS NULL;
  IF mm.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such markup.')); END IF;
  SELECT * INTO sh FROM public.plan_sheets WHERE id = mm.sheet_id;
  PERFORM public.wf_require_grant(sh.region_id, 'edit');
  UPDATE public.plan_markups SET archived_at = now(), archived_by = actor WHERE id = p_markup;
  PERFORM public.log_audit_write('plan_markup.markup_remove', 'plan_markups', p_markup::text, to_jsonb(mm), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_markup, 'archived', true);
END $$;

-- The guarded switch: ui.features gains the section "plan_markup" {enabled}, seeded off (the 1076 in-place idempotent patch).
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"plan_markup": {"enabled": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''plan_markup'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'plan_markup';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/plan_markup', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/sections/plan_markup/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'enabled' IS NOT NULL AND jsonb_typeof(s -> 'enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/plan_markup/enabled', 'invalid', 'true or false.'); END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"plan_markup"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/plan_markup' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON plan_sheets TO sham_definer;
GRANT SELECT, INSERT, UPDATE ON plan_pins TO sham_definer;
GRANT SELECT, INSERT, UPDATE ON plan_markups TO sham_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pm_enabled()', 'pm_plans_list(uuid)', 'pm_plan_create(uuid,text,jsonb,text)', 'pm_plan_archive(uuid,text)',
                           'pm_plan_get(uuid)', 'pm_pin_set(uuid,uuid,numeric,numeric,integer,text,text)', 'pm_pin_move(uuid,numeric,numeric,integer,text)',
                           'pm_pin_remove(uuid,text)', 'pm_markup_add(uuid,text,jsonb,text,integer,text)', 'pm_markup_remove(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION pm_plans_list(uuid), pm_plan_create(uuid,text,jsonb,text), pm_plan_archive(uuid,text), pm_plan_get(uuid),
  pm_pin_set(uuid,uuid,numeric,numeric,integer,text,text), pm_pin_move(uuid,numeric,numeric,integer,text), pm_pin_remove(uuid,text),
  pm_markup_add(uuid,text,jsonb,text,integer,text), pm_markup_remove(uuid,text) TO sham_app;

-- The tables are written only through the pm_* doors (owner sham_definer): the app role keeps row-scoped reads and loses direct writes.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON plan_sheets, plan_pins, plan_markups FROM sham_app;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('plan_markup_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('plan_sheets', 'plan_pins', 'plan_markups'), 'ui_features', 'section plan_markup added to ui.features'),
        'PM-1 (migration 9596, contract 0.15.9596): pins and simple drawing on site plans, default off.');

-- Data reset coverage (0152): plan sheets, pins and markups are site documents that a reset keeps (KEEP, next to me_admin_requests; the files stay in the object store and
-- the pins reference snags, which are kept). data_reset_plan() is patched in place (0361 pattern), never redefined, once, and raises when the anchor is gone.
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021538_plan_markup).
SELECT public.cat_reset_table_upsert('plan_sheets', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021538_plan_markup)');
SELECT public.cat_reset_table_upsert('plan_pins', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021538_plan_markup)');
SELECT public.cat_reset_table_upsert('plan_markups', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021538_plan_markup)');

GRANT SELECT, UPDATE ON public.plan_sheets, public.plan_pins, public.plan_markups TO sham_reset_owner;

-- ARC-08: row-level security on the new table(s) in the same migration (202701021538_plan_markup); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.plan_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_sheets FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.plan_sheets FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.plan_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_pins FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.plan_pins FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.plan_markups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_markups FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.plan_markups FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
