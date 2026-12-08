## F-3: كاتب خط الأساس (الهجرة 4126)

## العربية

### إضافة
- جداول `baseline_versions` و`baseline_entries` (0001) لم يكن لها كاتب منتج؛ أُضيفت الأبواب `baseline_version_create` / `baseline_entry_save` / `baseline_version_approve` / `baseline_versions_json` / `baseline_version_json` خلف وحدة الصلاحية `baseline` الموجودة (view للقراءة وedit للكتابة؛ التفويض المقيّد بمناطق يكتب مواقع مناطقه فقط، والاعتماد يتطلب التفويض لكل المناطق)، مع سبب إلزامي وقيد تدقيق لكل عملية.
- تُنشأ النسخة مسودة مزروعة من الخطة السارية؛ خط أساس المرحلة يتبع خط أساس المرحلة السابقة (قاعدة mapping.csv سطر 22، والرفض `before_previous_milestone` / `after_next_milestone` 422)؛ الاعتماد يجعل النسخة السارية منسوخة (superseded).
- تطبيق استيراد الماستر يكتب أعمدة خط الأساس في الملف (المالك `baseline`، اليوم العمود U فقط) في مسودة واحدة لكل تشغيلة؛ الاستيراد لا يعتمد أبدًا.
- المسارات `GET`/`POST /settings/baseline/versions`، `GET /settings/baseline/versions/{version_id}`، `PUT /settings/baseline/versions/{version_id}/entries`، `POST /settings/baseline/versions/{version_id}/approve`.
- الجدولان يحتفظان بـ SELECT وتُسحب منهما INSERT/UPDATE/DELETE/TRUNCATE: الكتابة عبر الأبواب فقط. لا جدول جديد ولا مفتاح صلاحية ولا دور.

## English

### Added
- The `baseline_versions` and `baseline_entries` tables (0001) had no product writer; this adds the doors `baseline_version_create` / `baseline_entry_save` / `baseline_version_approve` / `baseline_versions_json` / `baseline_version_json` behind the existing `baseline` permission module (view for the readers, edit for the writers; a region-filtered delegation writes only the sites of its regions, approve needs all regions), with a mandatory reason and an audit entry per call.
- A version is created as a draft seeded from the plan in force; a milestone baseline must follow the previous milestone's baseline (mapping.csv line 22; 422 `before_previous_milestone` / `after_next_milestone`); approving supersedes the version in force.
- The Master import apply writes the file's baseline columns (owner `baseline`, today only column U) into one draft version per run; an import never approves.
- Paths `GET`/`POST /settings/baseline/versions`, `GET /settings/baseline/versions/{version_id}`, `PUT /settings/baseline/versions/{version_id}/entries`, `POST /settings/baseline/versions/{version_id}/approve`.
- The tables keep SELECT and lose INSERT/UPDATE/DELETE/TRUNCATE: writes go through the doors only. No new table, permission key or role.
