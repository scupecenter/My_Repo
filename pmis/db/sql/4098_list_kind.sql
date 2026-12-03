-- 4098_list_kind: F3 state model (FR-4, contract 0.15.4098). Additive. Off by default: every list stays kind 'list'.
-- Mirror: db/sql/4098_list_kind.sql (kept identical to prisma/migrations/4098_list_kind/migration.sql).
--
-- Choice: one state model, in the place lists already live. The list catalogue gets a kind column: 'list' (today's behaviour) or 'state' (the list is a state model).
-- The names of the states are the existing label_en and label_ar of the values and their colour is the existing colour of the value, all editable in Settings > Lists
-- as before; nothing new to learn. A state list is closed (it accepts only its own values), so it cannot also allow other values.
--   1. list_catalogues.kind (CHECK list or state; a state list is not allow_other).
--   2. list_catalogue_json and admin_save_list_catalogue are patched in place from their live text (idempotent): kind is read, validated (list or state) and
--      saved on create and update, audited with the rest. No new function, grant, role, policy or permission key.

ALTER TABLE list_catalogues ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'list' CHECK (kind IN ('list', 'state'));
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'list_catalogues_state_closed' AND conrelid = 'public.list_catalogues'::regclass) THEN
    ALTER TABLE list_catalogues ADD CONSTRAINT list_catalogues_state_closed CHECK (NOT (kind = 'state' AND allow_other));
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.list_catalogue_json(public.list_catalogues)'::regprocedure);
  IF position('''kind'', c.kind' IN def) = 0 THEN
    IF position('''parent_catalogue'', c.parent_catalogue)' IN def) = 0 THEN RAISE EXCEPTION 'list_catalogue_json: the anchor was not found'; END IF;
    def := replace(def, '''parent_catalogue'', c.parent_catalogue)', '''parent_catalogue'', c.parent_catalogue, ''kind'', c.kind)');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_list_catalogue(text, boolean, jsonb, text, integer)'::regprocedure);
  IF position('c.kind' IN def) = 0 THEN
    -- 1. the key is known
    IF position('''multi_select'', ''parent_catalogue'') THEN' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_list_catalogue: the key list was not found'; END IF;
    def := replace(def, '''multi_select'', ''parent_catalogue'') THEN', '''multi_select'', ''parent_catalogue'', ''kind'') THEN');
    -- 2. the value is list or state, and a state list is closed
    IF position('  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_list_catalogue: the error check was not found'; END IF;
    def := replace(def, '  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(',
      '  IF p_patch ? ''kind'' AND coalesce(p_patch ->> ''kind'', '''') NOT IN (''list'', ''state'') THEN' || chr(10) ||
      '    errs := errs || public.reg_err_item(''/kind'', ''invalid'', ''list or state.'');' || chr(10) ||
      '  END IF;' || chr(10) ||
      '  IF coalesce(p_patch ->> ''kind'', '''') = ''state'' AND coalesce((p_patch ->> ''allow_other'')::boolean, false) THEN' || chr(10) ||
      '    errs := errs || public.reg_err_item(''/allow_other'', ''state_closed'', ''A state model accepts only its own values.'');' || chr(10) ||
      '  END IF;' || chr(10) ||
      '  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(');
    -- 3. create
    IF position('value_type, multi_select, parent_catalogue, updated_by)' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_list_catalogue: the insert columns were not found'; END IF;
    def := replace(def, 'value_type, multi_select, parent_catalogue, updated_by)', 'value_type, multi_select, parent_catalogue, kind, updated_by)');
    IF position('nullif(p_patch ->> ''parent_catalogue'', ''''), actor)' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_list_catalogue: the insert values were not found'; END IF;
    def := replace(def, 'nullif(p_patch ->> ''parent_catalogue'', ''''), actor)', 'nullif(p_patch ->> ''parent_catalogue'', ''''), coalesce(p_patch ->> ''kind'', ''list''), actor)');
    -- 4. update
    IF position('  c.multi_select := coalesce((p_patch ->> ''multi_select'')::boolean, c.multi_select);' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_list_catalogue: the update copy was not found'; END IF;
    def := replace(def, '  c.multi_select := coalesce((p_patch ->> ''multi_select'')::boolean, c.multi_select);',
      '  c.multi_select := coalesce((p_patch ->> ''multi_select'')::boolean, c.multi_select);' || chr(10) ||
      '  c.kind := coalesce(p_patch ->> ''kind'', c.kind);' || chr(10) ||
      '  IF c.kind = ''state'' AND c.allow_other THEN' || chr(10) ||
      '    PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/allow_other'', ''state_closed'', ''A state model accepts only its own values.'')));' || chr(10) ||
      '  END IF;');
    IF position('multi_select = c.multi_select, parent_catalogue = c.parent_catalogue,' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_list_catalogue: the update set was not found'; END IF;
    def := replace(def, 'multi_select = c.multi_select, parent_catalogue = c.parent_catalogue,', 'multi_select = c.multi_select, parent_catalogue = c.parent_catalogue, kind = c.kind,');
    EXECUTE def;
  END IF;
END $$;
