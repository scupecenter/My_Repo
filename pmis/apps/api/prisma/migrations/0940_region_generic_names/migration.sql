-- 0940_region_generic_names (review backlog RN-1): the seeded region display names become generic, "Region 1".."Region 7" (EN) and "منطقة 1".."منطقة 7" (AR).
-- Region codes and ids are not touched (they are keys used by imports, the staff registry and the API). Additive and idempotent: a row is renamed only while it still
-- holds the name migration 0013 seeded, so a name an administrator has already changed in Settings > Regions is kept, and a second run changes nothing.
UPDATE regions r
   SET name_en = 'Region ' || r.id, name_ar = 'منطقة ' || r.id
  FROM (VALUES (1, 'Tripoli', 'طرابلس'), (2, 'Middle', 'الوسطى'), (3, 'WM', 'الجبل الغربي'), (4, 'Zawia', 'الزاوية'),
               (5, 'Benghazi', 'بنغازي'), (6, 'GM', 'الجبل الأخضر'), (7, 'Sebha', 'سبها')) AS s(id, en, ar)
 WHERE r.id = s.id AND r.name_en = s.en AND (r.name_ar IS NULL OR r.name_ar = s.ar);
