-- 4096_hlc_fiber_team_list: the HLC internal fiber team becomes a Settings list (FINAL-S3, the part 1503 left out). Additive: one list catalogue, the values
-- already typed in records seeded as choices, one field switched from text to the existing list picker in place; no table, no grant, no permission or
-- visibility change; nothing is deleted.
-- Mirror: db/sql/4096_hlc_fiber_team_list.sql (kept identical to prisma/migrations/4096_hlc_fiber_team_list/migration.sql).
--
-- Same rule as 1503: the list is open (allow_other), so a team typed in an old record or by hand still saves, with the list_other warning. The list
-- starts with the team names already typed in HLC records (the owner adds or renames the rest in Settings > Registers > Lists).
-- Already done, not touched: deliverables gate_code (a picker over the phase gates, 1089), car booking vehicle (1088), meetings attendees (0056),
-- lessons applied_to and the warehouse quarantine exit (1503).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('FiberTeam', 'Internal fiber team', 'فريق الألياف الداخلي', false, 'pending', true, 'Teams offered on the HLC register (FINAL-S3). Another value can still be typed.')
ON CONFLICT (code) DO NOTHING;

-- the team names already typed in records stay valid choices (same rule as 1503)
INSERT INTO list_values (catalogue_code, code, label_en, sort_order)
SELECT 'FiberTeam', x.v, x.v, 1000 + (row_number() OVER (ORDER BY x.v))::int
FROM (
  SELECT DISTINCT btrim(r.data ->> 'internal_fiber_team') AS v FROM register_records r
   WHERE r.register_key = 'hlc' AND jsonb_typeof(r.data -> 'internal_fiber_team') = 'string'
) x
WHERE x.v <> '' AND char_length(x.v) <= 80 AND x.v !~ '[[:cntrl:];]'
  AND NOT EXISTS (SELECT 1 FROM list_values y WHERE y.catalogue_code = 'FiberTeam' AND lower(y.code) = lower(x.v))
ON CONFLICT (catalogue_code, code) DO NOTHING;

UPDATE register_fields f SET field_type = 'list_code', options = NULL, list_catalogue = 'FiberTeam'
WHERE f.register_key = 'hlc' AND f.code = 'internal_fiber_team' AND f.field_type = 'text' AND f.list_catalogue IS NULL;

SELECT tpl_sync_all();
