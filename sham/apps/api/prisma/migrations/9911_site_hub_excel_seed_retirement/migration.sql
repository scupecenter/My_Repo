-- 9911_site_hub_excel_seed_retirement: Site Hub structure is system-owned, never Excel-owned
-- (Master decision 450, item 9663, slice 4 of 4; carrier #1156).
-- Mirror: db/sql/9911_site_hub_excel_seed_retirement.sql (kept byte-identical).
--
-- What this later migration does, and what it never does:
--   * It preserves every existing value, identifier, attachment and history row. No site, task,
--     register record, document, audit or history table is updated or deleted here, and no
--     applied migration is edited: the Excel-derived seeds of 0051/0101 stay in history exactly
--     as applied, this migration only retires their ownership going forward.
--   * A Master column that matches the system definition keeps its row, its order, its letter,
--     its header and its section assignment; only its structure origin becomes 'system'. The
--     assignment is from now on a system definition an admin changes through the system
--     screens, never a seed an Excel file can regenerate or fall back to.
--   * A column that does not match the system definition (added outside the system template
--     (is_added, at any Master order), inactive, or carrying a section outside the seven
--     sub-menus plus status) is recorded once in site_hub_structure_review for an admin
--     decision. It is not deleted, not hidden, not regenerated and its values are not touched.
--   * Orphan assignments are narrowed to what is proven: only a TPL-MASTER part (template_id
--     'TPL-MASTER' whose definition kind is 'master') pointing at a register that no longer
--     exists is deleted. A template task field is a task input definition, so its row is never
--     deleted here; an orphan master_col assignment, and every other orphan template part, is
--     kept exactly as it is and queued in site_hub_structure_review for an admin decision.
--     An assignment that still resolves is a live system definition and stays.
--   * The queue is decided from the system screens (Settings > Registers > Columns) through
--     site_hub_structure_review_json / site_hub_structure_review_decide (admin.settings edit):
--     accept_system returns structure_origin to 'system', keep_review leaves it 'review'; both
--     are documented (decided_by, decided_at, decide_note, one audit row) and neither deletes
--     a value nor regenerates anything. Re-running this migration never re-queues a column or
--     assignment whose recorded detail is unchanged since the decision.
--   * The system alone generates templates and files (the signed template identity and the
--     header checksum of the import engine); an import carries values only, after preview and
--     validation staging, and a file whose structure changed is refused there instead of
--     redefining the system. This migration adds no second import path and no second engine.
--   * Idempotent: re-running it creates no second review row, deletes nothing further, writes
--     no second audit row and never re-seeds. Number 9911 verified free 2026-12-20 in main
--     (318edd32), in this carrier (#1156, head e9b10e8f) and in the reservation registry;
--     it sorts after 9910 and before the 9979 force-RLS blanket and the 9998 definer-door
--     blanket, so both blankets still cover the table and the door created here.

SELECT set_config('app.region_ids', '*', true);

-- 1. The review queue: one pending row per non-matching column and reason, decided by an admin
--    through the system screens. Written only by this migration and the door below.
CREATE TABLE IF NOT EXISTS public.site_hub_structure_review (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL DEFAULT 'master_column'
               CHECK (subject_kind IN ('master_column', 'template_task_field', 'template_part')),
  subject_key  text,
  master_ord   integer,
  letter       text NOT NULL,
  header       text NOT NULL,
  reason       text NOT NULL CHECK (reason IN ('added_outside_system_template', 'inactive_column', 'unknown_section', 'orphan_assignment')),
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by  uuid,
  decided_at  timestamptz,
  decide_note text
);
-- Reshape a queue table an earlier draft of this unmerged migration already created in a test
-- database; every statement is a no-op on the shape above.
ALTER TABLE public.site_hub_structure_review
  ADD COLUMN IF NOT EXISTS subject_kind text NOT NULL DEFAULT 'master_column',
  ADD COLUMN IF NOT EXISTS subject_key text;
ALTER TABLE public.site_hub_structure_review ALTER COLUMN master_ord DROP NOT NULL;
ALTER TABLE public.site_hub_structure_review DROP CONSTRAINT IF EXISTS site_hub_structure_review_reason_check;
ALTER TABLE public.site_hub_structure_review DROP CONSTRAINT IF EXISTS site_hub_structure_review_reason_chk;
ALTER TABLE public.site_hub_structure_review ADD CONSTRAINT site_hub_structure_review_reason_chk
  CHECK (reason IN ('added_outside_system_template', 'inactive_column', 'unknown_section', 'orphan_assignment'));
ALTER TABLE public.site_hub_structure_review DROP CONSTRAINT IF EXISTS site_hub_structure_review_subject_chk;
ALTER TABLE public.site_hub_structure_review ADD CONSTRAINT site_hub_structure_review_subject_chk
  CHECK ((subject_kind = 'master_column') = (master_ord IS NOT NULL));
DROP INDEX IF EXISTS public.site_hub_structure_review_pending_idx;
CREATE UNIQUE INDEX site_hub_structure_review_pending_idx
  ON public.site_hub_structure_review (subject_kind, coalesce(master_ord, -1), coalesce(subject_key, ''), reason)
  WHERE status = 'pending';
ALTER TABLE public.site_hub_structure_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_hub_structure_review FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'site_hub_structure_review' AND policyname = 'site_hub_structure_review_door') THEN
    CREATE POLICY site_hub_structure_review_door ON public.site_hub_structure_review FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
DO $$ DECLARE app_roles text; BEGIN
  EXECUTE 'ALTER TABLE public.site_hub_structure_review OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON public.site_hub_structure_review FROM PUBLIC';
  EXECUTE 'GRANT ALL ON public.site_hub_structure_review TO pmis_definer';
  -- Both application roles in one REVOKE (app_grants.sql grants sham_app directly, so naming
  -- pmis_app alone would leave sham_app writable), restricted to roles this install has.
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO app_roles
    FROM unnest(ARRAY['sham_app', 'pmis_app']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF app_roles IS NOT NULL THEN
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.site_hub_structure_review FROM %s', app_roles);
  END IF;
END $$;
COMMENT ON TABLE public.site_hub_structure_review IS 'Site Hub structure that does not match the system definition (9911): non-matching Master columns and orphan template assignments, kept exactly as they are, with their values, for an admin decision through site_hub_structure_review_decide. Nothing here is deleted or regenerated by an import.';

-- 2. Structure origin: 'system' for a column of the system definition, 'review' for a column
--    waiting in the queue above. There is no Excel origin any more, so no seed, assignment or
--    fallback can re-enter under an Excel name; a new column an admin adds in the system is
--    'system' by default and only the review reasons below move it to 'review'.
ALTER TABLE public.master_columns ADD COLUMN IF NOT EXISTS structure_origin text NOT NULL DEFAULT 'system';
ALTER TABLE public.master_columns DROP CONSTRAINT IF EXISTS master_columns_structure_origin_chk;
ALTER TABLE public.master_columns ADD CONSTRAINT master_columns_structure_origin_chk
  CHECK (structure_origin IN ('system', 'review'));
COMMENT ON COLUMN public.master_columns.structure_origin IS 'Who owns the structure of the column (9911): system = the system definition (templates and files are generated by the system alone); review = non-matching, waiting in site_hub_structure_review, values untouched. No Excel origin exists.';

-- 3. Record every non-matching column for review, with no Master-order condition: an added
--    column is queued at any ord, as are an inactive column and an unknown section. Values,
--    identifiers, attachments and history are not read for writing and not changed; the column
--    row itself stays exactly as it is. A row already decided with the same recorded detail is
--    not re-queued, so a documented decision survives a re-run of this migration.
INSERT INTO public.site_hub_structure_review (subject_kind, master_ord, letter, header, reason, detail)
SELECT 'master_column', mc.ord, mc.letter, mc.header, 'added_outside_system_template',
       jsonb_build_object('is_added', mc.is_added, 'sections', to_jsonb(mc.site_master_sections), 'owner', mc.owner)
FROM public.master_columns mc
WHERE mc.is_added
  AND NOT EXISTS (SELECT 1 FROM public.site_hub_structure_review r
                  WHERE r.subject_kind = 'master_column' AND r.master_ord = mc.ord AND r.reason = 'added_outside_system_template'
                    AND r.detail = jsonb_build_object('is_added', mc.is_added, 'sections', to_jsonb(mc.site_master_sections), 'owner', mc.owner));

INSERT INTO public.site_hub_structure_review (subject_kind, master_ord, letter, header, reason, detail)
SELECT 'master_column', mc.ord, mc.letter, mc.header, 'inactive_column',
       jsonb_build_object('is_added', mc.is_added, 'sections', to_jsonb(mc.site_master_sections), 'owner', mc.owner)
FROM public.master_columns mc
WHERE NOT mc.is_active
  AND NOT EXISTS (SELECT 1 FROM public.site_hub_structure_review r
                  WHERE r.subject_kind = 'master_column' AND r.master_ord = mc.ord AND r.reason = 'inactive_column'
                    AND r.detail = jsonb_build_object('is_added', mc.is_added, 'sections', to_jsonb(mc.site_master_sections), 'owner', mc.owner));

INSERT INTO public.site_hub_structure_review (subject_kind, master_ord, letter, header, reason, detail)
SELECT 'master_column', mc.ord, mc.letter, mc.header, 'unknown_section',
       jsonb_build_object('is_added', mc.is_added, 'sections', to_jsonb(mc.site_master_sections), 'owner', mc.owner)
FROM public.master_columns mc
WHERE NOT (mc.site_master_sections <@ ARRAY['design_acq', 'sow', 'cw', 'te', 'hoto', 'dismantle', 'om', 'status']::text[])
  AND NOT EXISTS (SELECT 1 FROM public.site_hub_structure_review r
                  WHERE r.subject_kind = 'master_column' AND r.master_ord = mc.ord AND r.reason = 'unknown_section'
                    AND r.detail = jsonb_build_object('is_added', mc.is_added, 'sections', to_jsonb(mc.site_master_sections), 'owner', mc.owner));

UPDATE public.master_columns mc SET structure_origin = 'review'
WHERE mc.structure_origin <> 'review'
  AND EXISTS (SELECT 1 FROM public.site_hub_structure_review r WHERE r.master_ord = mc.ord AND r.status = 'pending');

-- 4. Orphan assignments, narrowed to what is proven Excel/TPL-MASTER. The foreign keys
--    normally prevent orphans, so this is the guard for an install where a late-bound key was
--    never bound; every assignment that still resolves is a live system definition and is kept.
--    A template_task_fields row is a task input definition, not an assignment: it is never
--    deleted here. Its orphan master_col assignment is kept exactly as it is and queued for an
--    admin decision. The only deletion is a proven TPL-MASTER part (template_id 'TPL-MASTER'
--    and a definition of kind 'master') assigned to a register that does not exist; every
--    other orphan part is likewise kept and queued. The generation/fallback path itself is
--    deleted in code in the same carrier: site-master-sections.ts no longer carries the Excel
--    ranges or a default section generator, sections come from the system definition alone.
INSERT INTO public.site_hub_structure_review (subject_kind, subject_key, master_ord, letter, header, reason, detail)
SELECT 'template_task_field', tf.id::text, NULL, tf.master_col, tf.label, 'orphan_assignment',
       jsonb_build_object('task_code', tf.task_code, 'field_key', tf.field_key, 'master_col', tf.master_col, 'is_active', tf.is_active)
FROM public.template_task_fields tf
WHERE tf.master_col IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.master_columns mc WHERE mc.letter = tf.master_col)
  AND NOT EXISTS (SELECT 1 FROM public.site_hub_structure_review r
                  WHERE r.subject_kind = 'template_task_field' AND r.subject_key = tf.id::text
                    AND r.reason = 'orphan_assignment'
                    AND r.detail = jsonb_build_object('task_code', tf.task_code, 'field_key', tf.field_key, 'master_col', tf.master_col, 'is_active', tf.is_active));

DELETE FROM public.template_parts tp
WHERE tp.template_id = 'TPL-MASTER'
  AND EXISTS (SELECT 1 FROM public.template_definitions td
              WHERE td.template_id = tp.template_id AND td.kind = 'master')
  AND NOT EXISTS (SELECT 1 FROM public.register_definitions rd WHERE rd.register_key = tp.register_key);

INSERT INTO public.site_hub_structure_review (subject_kind, subject_key, master_ord, letter, header, reason, detail)
SELECT 'template_part', tp.template_id || ':' || tp.register_key, NULL, tp.register_key, tp.sheet_name, 'orphan_assignment',
       jsonb_build_object('template_id', tp.template_id, 'register_key', tp.register_key, 'sheet_name', tp.sheet_name)
FROM public.template_parts tp
WHERE NOT EXISTS (SELECT 1 FROM public.register_definitions rd WHERE rd.register_key = tp.register_key)
  AND NOT EXISTS (SELECT 1 FROM public.site_hub_structure_review r
                  WHERE r.subject_kind = 'template_part' AND r.subject_key = tp.template_id || ':' || tp.register_key
                    AND r.reason = 'orphan_assignment'
                    AND r.detail = jsonb_build_object('template_id', tp.template_id, 'register_key', tp.register_key, 'sheet_name', tp.sheet_name));

-- 5. The two doors of the queue, both for a user who may edit the settings (admin.settings
--    edit, the existing right; a System Admin or an all-regions delegate, as 12416): the read
--    door lists the pending rows, the decision door closes them with a documented decision.
--    accept_system adopts the structure as the system definition (a Master column returns to
--    structure_origin 'system', all its pending reasons decided together); keep_review leaves
--    structure_origin 'review'. Neither decision deletes a value, an assignment or a column,
--    and neither regenerates anything from a file.
CREATE OR REPLACE FUNCTION public.site_hub_structure_review_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid;
BEGIN
  a := public.app_actor();
  IF a IS NULL OR NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a user who may edit the settings can read the Site Hub structure review queue.'));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'subject_kind', r.subject_kind, 'subject_key', r.subject_key,
      'master_ord', r.master_ord, 'letter', r.letter, 'header', r.header,
      'reason', r.reason, 'detail', r.detail, 'status', r.status, 'created_at', r.created_at)
      ORDER BY r.subject_kind, r.master_ord NULLS LAST, r.letter, r.reason)
    FROM public.site_hub_structure_review r WHERE r.status = 'pending'), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.site_hub_structure_review_decide(p_id uuid, p_decision text, p_note text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  r public.site_hub_structure_review%ROWTYPE;
  before jsonb;
  after jsonb;
  origin text;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a user who may edit the settings can decide the Site Hub structure review queue.'));
  END IF;
  IF p_decision NOT IN ('accept_system', 'keep_review') OR length(btrim(coalesce(p_note, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The decision is accept_system or keep_review, with a note of at least 3 characters.'));
  END IF;
  SELECT * INTO r FROM public.site_hub_structure_review WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The Site Hub structure review row does not exist.'));
  END IF;
  IF r.status <> 'pending' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The Site Hub structure review row is already decided.'));
  END IF;
  before := to_jsonb(r);
  IF r.subject_kind = 'master_column' THEN
    -- One decision for the column: every pending reason of the column is decided together, so
    -- no column is left in 'review' with no pending row left to decide.
    UPDATE public.site_hub_structure_review
       SET status = CASE WHEN p_decision = 'accept_system' THEN 'resolved' ELSE 'dismissed' END,
           decided_by = a, decided_at = clock_timestamp(), decide_note = btrim(p_note)
     WHERE subject_kind = 'master_column' AND master_ord = r.master_ord AND status = 'pending';
    IF p_decision = 'accept_system' THEN
      UPDATE public.master_columns SET structure_origin = 'system' WHERE ord = r.master_ord;
    END IF;
    SELECT structure_origin INTO origin FROM public.master_columns WHERE ord = r.master_ord;
  ELSE
    -- An orphan assignment is kept exactly as it is under either decision; the decision only
    -- adopts it as system structure (resolved) or leaves it in review (dismissed), documented.
    UPDATE public.site_hub_structure_review
       SET status = CASE WHEN p_decision = 'accept_system' THEN 'resolved' ELSE 'dismissed' END,
           decided_by = a, decided_at = clock_timestamp(), decide_note = btrim(p_note)
     WHERE id = r.id;
  END IF;
  SELECT * INTO r FROM public.site_hub_structure_review WHERE id = p_id;
  after := to_jsonb(r) || jsonb_build_object('structure_origin', origin);
  PERFORM public.log_audit_write('site_hub_structure_review_decided',
    CASE WHEN r.subject_kind = 'master_column' THEN 'master_column' ELSE 'workflow' END,
    r.id::text, before, after, btrim(p_note));
  RETURN after;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'site_hub_structure_review_json()',
    'site_hub_structure_review_decide(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- 6. One audit row for the retirement, written once however often the migration re-runs.
INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'site_hub_excel_seed_retired', 'workflow', NULL,
       jsonb_build_object('migration', 9911,
         'review_pending', (SELECT count(*) FROM public.site_hub_structure_review WHERE status = 'pending'),
         'columns_system', (SELECT count(*) FROM public.master_columns WHERE structure_origin = 'system'),
         'columns_review', (SELECT count(*) FROM public.master_columns WHERE structure_origin = 'review')),
       'Site Hub structure is system-owned: Excel seed ownership and orphan Excel assignments retired, non-matching columns queued for review, values, identifiers, attachments and history preserved (migration 9911).'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'site_hub_excel_seed_retired');

-- 7. Data-reset classification: site_hub_structure_review is structure configuration, KEEP like
-- master_columns itself (0152 pattern, as 9992). A project data reset never deletes the review queue;
-- the reset role needs SELECT and UPDATE on a KEEP table for the coverage check.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position(quote_literal('site_hub_structure_review') IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ' || quote_literal('site_hub_structure_review'));
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.site_hub_structure_review TO pmis_reset_owner;
