-- 1153_free_text_to_lists (FINAL-S3, residue): the internal fiber team field becomes a Settings list.
-- Mirror: db/sql/1153_free_text_to_lists.sql (kept byte-identical).
-- The other three fields of the original four are already done on main and are NOT touched here: lessons_learned.applied_to and
-- warehouse.exit_kind/exit_reason are Settings lists since 1503 (list_code, open lists, catalogue WarehouseExitKind), and
-- deliverables.gate_code is the phase_gate table-link picker since 1089. Re-applying the original text here would regress all
-- three (a closed QuarantineExitKind breaks the warehouse exit wording; deleting the gate_code link breaks the picker).
-- Remaining: the internal fiber team field held typed text where the values are a short, known set. It now points to the
-- FiberTeam list catalogue (Settings > Registers > Lists), open (allow_other) so existing text stays valid, seeded with the
-- values already typed in records. Additive: one catalogue, its seeded values, one field row switched in place; no table,
-- no grant, no permission change.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('FiberTeam', 'Internal fiber team', 'فريق الألياف الداخلي', false, 'pending', true, 'Teams offered on the internal fiber register. Add the team names here.')
ON CONFLICT (code) DO NOTHING;

-- the values already typed in records stay valid choices (same rule as 1503)
INSERT INTO list_values (catalogue_code, code, label_en, sort_order)
SELECT 'FiberTeam', x.v, x.v, 1000 + (row_number() OVER (ORDER BY x.v))::int
FROM (
  SELECT DISTINCT btrim(r.data ->> 'internal_fiber_team') AS v FROM register_records r
   WHERE r.register_key = 'hlc' AND jsonb_typeof(r.data -> 'internal_fiber_team') = 'string'
) x
WHERE x.v <> '' AND char_length(x.v) <= 80 AND x.v !~ '[[:cntrl:];]'
  AND NOT EXISTS (SELECT 1 FROM list_values y WHERE y.catalogue_code = 'FiberTeam' AND lower(y.code) = lower(x.v))
ON CONFLICT (catalogue_code, code) DO NOTHING;

DO $$
DECLARE n int;
BEGIN
  UPDATE register_fields SET field_type = 'list_code', options = NULL, list_catalogue = 'FiberTeam'
   WHERE register_key = 'hlc' AND code = 'internal_fiber_team' AND field_type = 'text' AND list_catalogue IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 AND NOT EXISTS (SELECT 1 FROM register_fields WHERE register_key = 'hlc' AND code = 'internal_fiber_team' AND field_type = 'list_code' AND list_catalogue = 'FiberTeam') THEN
    RAISE EXCEPTION 'register field hlc.internal_fiber_team is not a free text field to convert';
  END IF;
END $$;

SELECT tpl_sync_all();
