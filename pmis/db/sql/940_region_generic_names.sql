-- 0940_region_generic_names (review backlog RN-1): the seeded region display names become generic, "Region 1".."Region 7" (EN) and "منطقة 1".."منطقة 7" (AR).
-- Region codes and ids are not touched (they are keys used by imports, the staff registry and the API). Additive and idempotent: a row is renamed only while it still
-- holds the name migration 0013 seeded, so a name an administrator has already changed in Settings > Regions is kept, and a second run changes nothing.
UPDATE regions r
   SET name_en = 'Region ' || r.id, name_ar = 'منطقة ' || r.id
  FROM (VALUES (1, 'Tripoli', 'طرابلس'), (2, 'Middle', 'الوسطى'), (3, 'WM', 'الجبل الغربي'), (4, 'Zawia', 'الزاوية'),
               (5, 'Benghazi', 'بنغازي'), (6, 'GM', 'الجبل الأخضر'), (7, 'Sebha', 'سبها')) AS s(id, en, ar)
 WHERE r.id = s.id AND r.name_en = s.en AND (r.name_ar IS NULL OR r.name_ar = s.ar);

-- Imports and site creation resolve a region only through region_aliases (migration 0059), so the new names are added there too. The aliases that
-- already exist (the old names, the codes, the "Area" values) are kept as they are, and Settings > Template mapping > Region aliases still edits them.
INSERT INTO region_aliases (alias, label, region_id, note)
SELECT lower(x.alias), x.alias, r.id, x.note
  FROM regions r CROSS JOIN LATERAL (VALUES (r.name_en, 'English name'), (r.name_ar, 'Arabic name')) AS x(alias, note)
 WHERE r.id BETWEEN 1 AND 7 AND x.alias IS NOT NULL AND x.alias IN ('Region ' || r.id, 'منطقة ' || r.id)
ON CONFLICT (alias) DO NOTHING;
