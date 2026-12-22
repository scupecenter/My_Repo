-- Migration 99995 (L4-4, v2 wave 0; renumbered from 10021 at the union over main, because 10021 sorts before 1382 in lexicographic order and 1382 adds the same column): state kinds — the kind column on list_values (decision 23, m-11).
-- Contract 0.15.99995. Additive. Mirror: db/sql/99995_state_kind_column.sql (kept identical).
--
-- Reconciliation (decision 23): main knows five kinds (open/wait/done/late/lock, inferred from the name);
-- #1505 assumed seven (open/progress/waiting/done/late/rejected/neutral, stored). The stored kind is the
-- closed seven, AND lock stays as an eighth kind for frozen/locked states (dropping it would erase the
-- frozen-state signal and its colour; dropping the seven would keep the rejected/late colour conflation).
--   1. list_values.kind: the closed eight, default 'neutral', CHECK in the database.
--   2. Backfill from the value names (recorded, reviewable): rejected first (rejected/void/cancelled/failed),
--      then done (approved/accepted/closed/complete/done/signed/paid/passed), late (overdue/late/expired),
--      lock (draft/locked/frozen/archived/superseded/entry), waiting (pending/waiting/due/deferred/on hold/
--      in review/review), progress (in progress/started), open (open/submitted/active/generated/in approval);
--      everything else stays neutral. In particular wait -> waiting, and values that main inferred as lock
--      stay lock and keep the distinct lock colour.
--   3. admin_save_list_value accepts 'kind' (same validation, same audit via list_value_json, which gains
--      the kind), and the TPL-LISTVALUES template columns gain the kind column, so the kind round-trips
--      through the list import. The web kind editor and the colour overrides are migration 99996's companion
--      work (same PR): the column lands here, the editor reads it there.
-- Data reset: list_values keeps its classification. Nothing is deleted anywhere in this migration.

ALTER TABLE list_values ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'neutral'
  CHECK (kind IN ('open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral', 'lock'));

-- 1382 (FR-4) already added the column with a seven-kind CHECK (no lock); widen it to the
-- reconciled eight before the backfill below writes 'lock'.
ALTER TABLE list_values DROP CONSTRAINT IF EXISTS list_values_kind_check;
ALTER TABLE list_values ADD CONSTRAINT list_values_kind_check
  CHECK (kind IN ('open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral', 'lock'));

-- Backfill: the name patterns are the same rules stateKind.suggestKind() uses on the web, in the same
-- precedence (rejected before late, done before open). A value that matches nothing stays neutral.
UPDATE public.list_values SET kind = CASE
  WHEN lower(code) ~ '(reject|void|cancel|fail)' OR lower(label_en) ~ '(reject|void|cancel|fail)' THEN 'rejected'
  WHEN lower(code) ~ '(approv|accept|clos|complet|done|sign|paid|pass)' OR lower(label_en) ~ '(approv|accept|clos|complet|done|sign|paid|pass)' THEN 'done'
  WHEN lower(code) ~ '(overdue|late|expir)' OR lower(label_en) ~ '(overdue|late|expir)' THEN 'late'
  WHEN lower(code) ~ '(draft|lock|frozen|archiv|supersed|entry|^na$|n/a)' OR lower(label_en) ~ '(draft|lock|frozen|archiv|supersed|entry)' THEN 'lock'
  WHEN lower(code) ~ '(pending|waiting|due|defer|on hold|review)' OR lower(label_en) ~ '(pending|waiting|due|defer|on hold|review)' THEN 'waiting'
  WHEN lower(code) ~ '(in.?progress|started)' OR lower(label_en) ~ '(in.?progress|started)' THEN 'progress'
  WHEN lower(code) ~ '(^open|submit|active|generat|in.?approval)' OR lower(label_en) ~ '(^open|submit|active|generat|in.?approval)' THEN 'open'
  ELSE 'neutral' END
WHERE kind = 'neutral';

-- The audit JSON of a list value gains the kind.
CREATE OR REPLACE FUNCTION list_value_json(v public.list_values) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', v.id, 'code', v.code, 'label_en', v.label_en, 'label_ar', v.label_ar, 'aliases', to_jsonb(v.aliases), 'groups', to_jsonb(v.groups),
    'sort_order', v.sort_order, 'is_active', v.is_active, 'version', v.version, 'colour', v.colour, 'kind', v.kind, 'is_default', v.is_default,
    'parent_value_id', v.parent_value_id, 'parent_code', (SELECT p.code FROM public.list_values p WHERE p.id = v.parent_value_id),
    'deactivate_reason', v.deactivate_reason, 'deactivated_at', v.deactivated_at)
$$;

-- The TPL-LISTVALUES template columns gain the kind column, so the kind round-trips through the import.
CREATE OR REPLACE FUNCTION tpl_list_values_columns() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('code', 'code',        'header', 'Value code',         'type', 'text',   'kind', 'field', 'required', true,  'derived', false),
    jsonb_build_object('code', 'label_en',    'header', 'Label EN',           'type', 'text',   'kind', 'field', 'required', true,  'derived', false),
    jsonb_build_object('code', 'label_ar',    'header', 'Label AR',           'type', 'text',   'kind', 'field', 'required', false, 'derived', false),
    jsonb_build_object('code', 'aliases',     'header', 'Aliases (separate with ;)', 'type', 'text', 'kind', 'field', 'required', false, 'derived', false),
    jsonb_build_object('code', 'colour',      'header', 'Colour (#RRGGBB)',   'type', 'text',   'kind', 'field', 'required', false, 'derived', false),
    jsonb_build_object('code', 'kind',        'header', 'Kind (open, progress, waiting, done, late, rejected, neutral, lock)', 'type', 'text', 'kind', 'field', 'required', false, 'derived', false),
    jsonb_build_object('code', 'parent_code', 'header', 'Parent value',       'type', 'text',   'kind', 'field', 'required', false, 'derived', false),
    jsonb_build_object('code', 'sort_order',  'header', 'Sort order',         'type', 'number', 'kind', 'field', 'required', false, 'derived', false))
$$;

-- Patch admin_save_list_value (0102) in place from the stored text, idempotent: accept 'kind', validate it
-- against the closed eight, store it on create and on update. The stored text is the base; the patch is
-- a no-op once applied (the 0566 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_list_value(text,uuid,jsonb,text,integer)'::regprocedure);
  IF position('''colour'', ''kind'', ''is_default''' IN def) = 0 THEN
    -- the allowed keys
    def := replace(def,
      '''code'', ''label_en'', ''label_ar'', ''aliases'', ''groups'', ''sort_order'', ''is_active'', ''colour'', ''is_default'', ''parent_code''',
      '''code'', ''label_en'', ''label_ar'', ''aliases'', ''groups'', ''sort_order'', ''is_active'', ''colour'', ''kind'', ''is_default'', ''parent_code''');
    -- the validation, next to the colour validation
    def := replace(def,
      E'  IF p_patch ? ''colour'' AND jsonb_typeof(p_patch -> ''colour'') <> ''null'' AND (jsonb_typeof(p_patch -> ''colour'') <> ''string'' OR (p_patch ->> ''colour'') !~ ''^#[0-9A-Fa-f]{6}$'') THEN\n    errs := errs || public.reg_err_item(''/colour'', ''invalid'', ''A colour as #RRGGBB.'');\n  END IF;',
      E'  IF p_patch ? ''colour'' AND jsonb_typeof(p_patch -> ''colour'') <> ''null'' AND (jsonb_typeof(p_patch -> ''colour'') <> ''string'' OR (p_patch ->> ''colour'') !~ ''^#[0-9A-Fa-f]{6}$'') THEN\n    errs := errs || public.reg_err_item(''/colour'', ''invalid'', ''A colour as #RRGGBB.'');\n  END IF;\n  IF p_patch ? ''kind'' AND (p_patch ->> ''kind'') NOT IN (''open'', ''progress'', ''waiting'', ''done'', ''late'', ''rejected'', ''neutral'', ''lock'') THEN\n    errs := errs || public.reg_err_item(''/kind'', ''invalid'', ''One of open, progress, waiting, done, late, rejected, neutral, lock.'');\n  END IF;');
    -- the create: the column list and the values
    def := replace(def,
      'INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, aliases, groups, sort_order, is_active, colour, parent_value_id, is_default, updated_by)',
      'INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, aliases, groups, sort_order, is_active, colour, kind, parent_value_id, is_default, updated_by)');
    def := replace(def,
      'coalesce((p_patch ->> ''is_active'')::boolean, true), nullif(p_patch ->> ''colour'', ''''), v_parent, false, actor)',
      'coalesce((p_patch ->> ''is_active'')::boolean, true), nullif(p_patch ->> ''colour'', ''''), coalesce(nullif(p_patch ->> ''kind'', ''''), ''neutral''), v_parent, false, actor)');
    -- the update: the SET list, next to the colour line
    def := replace(def,
      E'      colour = CASE WHEN p_patch ? ''colour'' THEN nullif(p_patch ->> ''colour'', '''') ELSE colour END,',
      E'      colour = CASE WHEN p_patch ? ''colour'' THEN nullif(p_patch ->> ''colour'', '''') ELSE colour END,\n      kind = CASE WHEN p_patch ? ''kind'' THEN p_patch ->> ''kind'' ELSE kind END,');
    EXECUTE def;
  END IF;
END $$;

-- Grants: the patched functions keep their owners and grants (CREATE OR REPLACE keeps them; the DO block
-- re-executes the stored definition, which carries no grant change). The new column needs no new grant.

-- 1382's admin_save_list_value already accepts 'kind' but validates the seven kinds without
-- 'lock'; widen its validation to the reconciled eight (idempotent patch in place).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_list_value(text,uuid,jsonb,text,integer)'::regprocedure);
  IF position('''rejected'', ''neutral'', ''lock'')' IN def) = 0 THEN
    def := replace(def,
      'NOT IN (''open'', ''progress'', ''waiting'', ''done'', ''late'', ''rejected'', ''neutral'')',
      'NOT IN (''open'', ''progress'', ''waiting'', ''done'', ''late'', ''rejected'', ''neutral'', ''lock'')');
    def := replace(def,
      'One of: open, progress, waiting, done, late, rejected, neutral.',
      'One of: open, progress, waiting, done, late, rejected, neutral, lock.');
    EXECUTE def;
  END IF;
END $$;
