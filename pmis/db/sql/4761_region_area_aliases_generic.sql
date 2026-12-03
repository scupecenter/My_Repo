-- 4761_region_area_aliases_generic (review backlog m113): the "Area" aliases follow the generic region names of
-- migration 0948, so a file that says "Region 1 Area" resolves exactly like the old "Tripoli Area" did. The old
-- aliases stay as they are; Settings > Template mapping > Region aliases still edits them. Additive and idempotent.
INSERT INTO region_aliases (alias, label, region_id, note)
SELECT lower(x.alias), x.alias, r.id, x.note
  FROM regions r CROSS JOIN LATERAL (VALUES ('Region ' || r.id || ' Area', 'English name')) AS x(alias, note)
 WHERE r.id BETWEEN 1 AND 7
ON CONFLICT (alias) DO NOTHING;
