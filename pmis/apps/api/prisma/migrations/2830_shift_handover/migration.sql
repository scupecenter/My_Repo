-- 2830_shift_handover (N-138): a digital shift handover log on a site. End-of-shift notes the next shift reads and confirms.
-- Mirror: apps/api/prisma/migrations/2830_shift_handover/migration.sql (kept identical).
--
-- WHY. Rotating field teams hand a site over between shifts on paper or chat; the note gets lost and nobody can tell whether the
-- next shift actually read it. N-138 keeps the note on the site, with a read confirmation per reader. It stands alone: it does not
-- depend on attendance (Connect M4 may complement it later).
--
-- WHAT THIS ADDS (and nothing else):
--   1. shift_handovers: one row per handover note (site, shift date + label, notes, draft/submitted, soft void via hidden).
--   2. shift_handover_confirms: one row per reader confirmation (handover, user, when); unique per reader.
--   3. Door functions, definer-owned like the rest of the engine: shift_handover_site (the scope check), shift_handover_add /
--      shift_handover_update / shift_handover_submit / shift_handover_void / shift_handover_confirm as the only write doors.
--   4. No permission is widened and no existing policy changes. Reading follows the region read scope of the site; writing needs
--      the sites edit right in the region of the site (the same right that edits the site). Confirming needs only the read scope:
--      any reader of the site can confirm they read the note.
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.shift_handovers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id      uuid NOT NULL REFERENCES public.sites (id) ON DELETE CASCADE,
  region_id    integer NOT NULL,
  shift_date   date NOT NULL,
  shift_label  text NOT NULL CHECK (length(btrim(shift_label)) BETWEEN 1 AND 60),
  notes        text NOT NULL CHECK (length(btrim(notes)) BETWEEN 1 AND 4000),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  author_id    uuid REFERENCES public.users (id) ON DELETE SET NULL,
  submitted_at timestamptz,
  hidden       boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shift_handovers_site ON public.shift_handovers (site_id, shift_date DESC) WHERE NOT hidden;

CREATE TABLE IF NOT EXISTS public.shift_handover_confirms (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handover_id  uuid NOT NULL REFERENCES public.shift_handovers (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (handover_id, user_id)
);
CREATE INDEX IF NOT EXISTS shift_handover_confirms_handover ON public.shift_handover_confirms (handover_id);

ALTER TABLE public.shift_handovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_handovers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.shift_handovers;
CREATE POLICY rls_select ON public.shift_handovers FOR SELECT USING (app_region_read(false, region_id));

ALTER TABLE public.shift_handover_confirms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_handover_confirms FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.shift_handover_confirms;
CREATE POLICY rls_select ON public.shift_handover_confirms FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.shift_handovers h WHERE h.id = handover_id AND app_region_read(false, h.region_id))
);

DROP TRIGGER IF EXISTS a_wf_backstop ON public.shift_handovers;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.shift_handovers FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
DROP TRIGGER IF EXISTS a_wf_backstop ON public.shift_handover_confirms;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.shift_handover_confirms FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The site of a handover, checked for the caller: unknown or out of the read scope is not_found; a write also needs the sites
-- edit right in its region.
CREATE OR REPLACE FUNCTION public.shift_handover_site(p_site uuid, p_write boolean) RETURNS public.sites
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.sites%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_write THEN
    regs := public.wf_actor_regions('sites', 'edit');
    IF regs IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  END IF;
  RETURN s;
END $$;

-- The handover row, checked the same way through its site.
CREATE OR REPLACE FUNCTION public.shift_handover_row(p_id uuid, p_write boolean) RETURNS public.shift_handovers
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h public.shift_handovers%ROWTYPE;
BEGIN
  SELECT * INTO h FROM public.shift_handovers WHERE id = p_id AND NOT hidden;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.shift_handover_site(h.site_id, p_write);
  RETURN h;
END $$;


-- The next shift hears about a submitted note: everyone in the site's read scope on module 'sites' except the author.
CREATE OR REPLACE FUNCTION public.shift_handover_notify(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h public.shift_handovers%ROWTYPE; sc text; u uuid;
BEGIN
  SELECT * INTO h FROM public.shift_handovers WHERE id = p_id AND NOT hidden AND status = 'submitted';
  IF NOT FOUND THEN RETURN; END IF;
  SELECT site_code INTO sc FROM public.sites WHERE id = h.site_id;
  FOR u IN SELECT x.id FROM public.users x
           WHERE x.id IS DISTINCT FROM h.author_id AND public.reg_user_in_scope(x.id, h.region_id, 'sites') LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (u, 'in_app', 'shift_handover',
            'Shift handover: ' || coalesce(sc, 'site') || ' / ' || h.shift_label || ' ' || h.shift_date::text,
            left(h.notes, 300), '/sites/' || h.site_id::text || '/handover');
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.shift_handover_add(p_site uuid, p_shift_date date, p_shift_label text, p_notes text, p_submit boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.sites%ROWTYPE; lbl text := btrim(coalesce(p_shift_label, '')); nts text := btrim(coalesce(p_notes, '')); nid uuid;
BEGIN
  s := public.shift_handover_site(p_site, true);
  IF length(lbl) < 1 OR length(lbl) > 60 OR length(nts) < 1 OR length(nts) > 4000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Shift label 1-60 and notes 1-4000 characters.'));
  END IF;
  INSERT INTO public.shift_handovers (site_id, region_id, shift_date, shift_label, notes, status, author_id, submitted_at)
    VALUES (s.id, s.region_id, coalesce(p_shift_date, current_date), lbl, nts,
            CASE WHEN p_submit THEN 'submitted' ELSE 'draft' END, public.app_actor(),
            CASE WHEN p_submit THEN now() END)
    RETURNING id INTO nid;
  IF p_submit THEN PERFORM public.shift_handover_notify(nid); END IF;
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION public.shift_handover_update(p_id uuid, p_shift_date date, p_shift_label text, p_notes text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h public.shift_handovers%ROWTYPE; lbl text := btrim(coalesce(p_shift_label, '')); nts text := btrim(coalesce(p_notes, ''));
BEGIN
  h := public.shift_handover_row(p_id, true);
  IF h.status <> 'draft' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft can be edited.')); END IF;
  IF length(lbl) < 1 OR length(lbl) > 60 OR length(nts) < 1 OR length(nts) > 4000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Shift label 1-60 and notes 1-4000 characters.'));
  END IF;
  UPDATE public.shift_handovers SET shift_date = coalesce(p_shift_date, shift_date), shift_label = lbl, notes = nts, updated_at = now() WHERE id = h.id;
END $$;

CREATE OR REPLACE FUNCTION public.shift_handover_submit(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h public.shift_handovers%ROWTYPE;
BEGIN
  h := public.shift_handover_row(p_id, true);
  IF h.status <> 'draft' THEN RETURN; END IF; -- idempotent
  UPDATE public.shift_handovers SET status = 'submitted', submitted_at = now(), updated_at = now() WHERE id = h.id;
  PERFORM public.shift_handover_notify(h.id);
END $$;

CREATE OR REPLACE FUNCTION public.shift_handover_void(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h public.shift_handovers%ROWTYPE;
BEGIN
  h := public.shift_handover_row(p_id, true);
  UPDATE public.shift_handovers SET hidden = true, updated_at = now() WHERE id = h.id;
END $$;

-- A reader confirms they read the note. Read scope is enough; idempotent per reader.
CREATE OR REPLACE FUNCTION public.shift_handover_confirm(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h public.shift_handovers%ROWTYPE;
BEGIN
  h := public.shift_handover_row(p_id, false);
  IF h.status <> 'submitted' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a submitted handover can be confirmed.')); END IF;
  INSERT INTO public.shift_handover_confirms (handover_id, user_id) VALUES (h.id, public.app_actor())
    ON CONFLICT (handover_id, user_id) DO NOTHING;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.shift_handovers TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shift_handover_confirms TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['shift_handover_site(uuid,boolean)', 'shift_handover_row(uuid,boolean)', 'shift_handover_notify(uuid)', 'shift_handover_add(uuid,date,text,text,boolean)', 'shift_handover_update(uuid,date,text,text)', 'shift_handover_submit(uuid)', 'shift_handover_void(uuid)', 'shift_handover_confirm(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.shift_handover_add(uuid, date, text, text, boolean), public.shift_handover_update(uuid, date, text, text), public.shift_handover_submit(uuid), public.shift_handover_void(uuid), public.shift_handover_confirm(uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION public.shift_handover_site(uuid, boolean), public.shift_handover_row(uuid, boolean), public.shift_handover_notify(uuid) FROM pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.shift_handovers FROM pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.shift_handover_confirms FROM pmis_app;
    GRANT SELECT ON public.shift_handovers TO pmis_app;
    GRANT SELECT ON public.shift_handover_confirms TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): a handover belongs to its site and goes with it; the confirmations cascade with their handover.
-- data_reset_plan() and data_reset_core() are accumulating functions: patch the stored text idempotently (0361 pattern), never redefine them from an old base.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''shift_handovers''' IN def) = 0 THEN
    IF position('(''task_checklist_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_checklist_items row was not found'; END IF;
    def := replace(def, '(''task_checklist_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_checklist_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''shift_handovers'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''shift_handovers''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ''task_checklist_items'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ''task_checklist_items'', ',
      '''team_scope_checks'', ''comment_mentions'', ''task_checklist_items'', ''shift_handovers'', ''shift_handover_confirms'', ');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, DELETE ON public.shift_handovers TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.shift_handover_confirms TO pmis_reset_owner;
