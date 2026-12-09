## الموقع: حزمة الموقع بصيغة PDF

### إضافة
- Site pack as one PDF (contract 0.15.9546, label only): `POST /exports/master` takes `site_pack.format` (`zip` by default, or `pdf`). The PDF is built by the server PDF engine already used for the weekly pack, with a section for each part and the same parts, columns and rights as the zip. A part shows at most 1500 rows; the zip has all. The Site export menu gets a "Site pack (PDF)" entry. No migration, no new package.
