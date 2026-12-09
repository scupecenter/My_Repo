# مقترح: قسم المستندات، التوليد التلقائي للوثائق، الجداول الشبيهة بالإكسل، وأنواع البيانات

Status (checked against main 2026-12-09): 15 of 22 points executed, 7 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

1. 1e Bulk actions: multi-site ZIP, bulk upload by filename, bulk generate, spreadsheet export of the grid. Missing: ZIP and name-based upload exist (zip.service.ts, naming.ts, POST /library/archive/zip); bulk generate and grid spreadsheet export not found
2. 2b Per-site readiness check (prior tasks done, no blocker such as open CW note, DLP end before FAC). Missing: no readiness evaluation found in library.service.ts or render.ts
3. 2d Issue: never-reused serial, QR code to the record, store template version used. Missing: serial/ref_no and template version stored (render.ts ref_no); QR is an empty placeholder (qr_svg_uri set to empty string in render.ts:104), so the QR is not produced
4. 2e Formats: PDF default, document-editor when template is document-editor, spreadsheet for item tables; bulk output as ZIP. Missing: no document-editor or spreadsheet output path in library/*; bulk generation ZIP not found
5. 2f After issue: sign and stamp, upload signed copy, L1/L2 approval; void with reason and re-issue; all audited. Missing: POST /library/generated/{id}/void and download exist; signed-copy upload into the slot is the ordinary slot upload
6. 6b Flexible upload: accept older-version template by matching hidden column codes (dropped ignored with warning, new left empty, reject only on type change). Missing: not found in master-import or templates import service
7. Plan items 5 and 6: generation engine, document-editor, bulk, TE forms. Missing: engine exists under /library; document-editor, bulk, TE forms not found



طلب المالك 2026-11-14. الحالة: مقترح معتمد افتراضياً للتنفيذ على مراحل، ويمكن للمالك تعديل أي بند.

## ما هو موجود اليوم (للبناء عليه لا لتكراره)
- مكتبة المستندات في الإعدادات (`/document-library`): تعريف كل مستند بالبيانات (الاسم، النوع، المكان، الإلزام، الصيغ، الحجم، النموذج الفارغ).
- خانات المستندات في المهام والسجلات وQC، والرفع والتنزيل والضغط ZIP وتسمية الملفات واقتراح المكان (`documents/*`).
- عقد «النماذج المولدة» موجود في `openapi.yaml` (`/generated-forms` مع generate وvoid وdownload) لكن **غير منفذ** في الواجهة البرمجية بعد. نماذج CW المعتمدة HTML في `design/forms/source/` (DN وRN وPAC وFAC).
- عرض المواقع الأفقي (جدول) والعمودي، والقوالب تتجدد بإصدار جديد عند تغيير الحقول.

## 1. قسم المستندات (المركز)
**العرض الرئيسي: جدول شبيه بالإكسل**
- الصفوف: المواقع. الأعمدة: كل خانة مستند تقبل ملفات (حسب المرحلة أو السجل أو QC)، مجمّعة تحت عناوين المراحل.
- كل خلية تعرض الحالة بلون ورمز: ناقص، مرفوع بانتظار الاعتماد، معتمد، منتهي الصلاحية، غير مطلوب لهذا الموقع، **قابل للتوليد الآن**، محجوب (مع السبب).
- البحث المتقدم: لصق قائمة Site IDs دفعة واحدة (سطر أو فاصلة)، مع الفلترة بالمنطقة والمرحلة ونوع المستند والحالة والمقاول والتاريخ. الأعمدة المعروضة قابلة للاختيار وتُحفظ كعرض شخصي.
- إجراءات الخلية: عرض، تنزيل، رفع نسخة جديدة، توليد، طباعة، سجل النسخ.
- إجراءات جماعية: تنزيل ZIP لعدة مواقع أو أنواع، رفع جماعي بالاعتماد على تسمية الملفات (موجودة)، توليد جماعي، تصدير الجدول إلى spreadsheet.

**إعدادات خاصة بالمواقع (داخل قسم المستندات)**
- وسم مستند بأنه غير مطلوب لموقع معين مع سبب، أو إضافة خانة إضافية لموقع واحد، أو نقل ملف مرفوع خطأً إلى خانته الصحيحة.

**الإعدادات العامة (في إعدادات النظام، مكتبة المستندات)**
- إنشاء نوع مستند جديد، وتحديد مكانه أو أماكنه (مهمة، سجل، QC، الموقع)، ونقله، وتغيير اسمه ونوعه وشروطه.
- قاعدة الحذف نفسها المعتمدة: حذف نهائي إن لم يُرفع عليه أي ملف، وتعطيل إن وُجد ملف، مع بيان السبب.
- المستند يظهر في مكانه الأصلي في كل سجل أيضاً؛ القسم المركزي وخانات السجلات وجهان لمصدر واحد.

## 2. التوليد التلقائي للوثائق (Generate Document)
**المعالج**
1. اختيار نوع الوثيقة (تظهر فقط الأنواع التي لها نموذج قياسي مرفوع).
2. اختيار موقع أو عدة مواقع (لصق Site IDs).
3. تحديد التاريخ والحقول الإضافية التي يطلبها النموذج (مثلاً المستودع، أرقام الأوامر).
4. **فحص الجاهزية لكل موقع**: هل اكتملت المهام السابقة لهذا المستند، ولا يوجد مانع (مثل ملاحظة CW مفتوحة تمنع PAC، أو عدم انتهاء DLP قبل FAC). الموقع غير الجاهز يظهر بسببه ولا يُولَّد له.
5. معاينة الوثيقة معبأة تلقائياً من بيانات الموقع والمستودع ومصفوفة المسؤوليات، مع إبراز أي حقل ناقص.
6. الإصدار: رقم تسلسلي لا يُعاد استخدامه، ورمز QR يعود للسجل، وحفظ نسخة النموذج المستخدمة.

**الصيغ**: PDF افتراضياً (للطباعة والختم)، وÙØ­Ø±Ø± Ø§ÙÙØ³ØªÙØ¯Ø§Øª عندما يكون النموذج المرفوع document-editor، وØ¬Ø¯ÙÙ Ø¨ÙØ§ÙØ§Øª لجداول البنود. التوليد الجماعي يخرج ملف ZIP.

**بعد الإصدار**: طباعة، توقيع وختم، ثم رفع النسخة الموقعة في الخانة نفسها، فتدخل اعتماد L1 ثم L2. الوثيقة الخاطئة تُلغى بسبب وتُعاد برقم جديد. كل توليد وإلغاء وتنزيل يُسجَّل.

**النماذج**: يرفع المسؤول النموذج (HTML حالياً، وÙØ­Ø±Ø± Ø§ÙÙØ³ØªÙØ¯Ø§Øª في مرحلة لاحقة) ويربط كل خانة فيه بحقل من بيانات الموقع عبر محرر ربط يختار من قائمة الحقول، **بما فيها الأعمدة المضافة حديثاً**. لا حاجة لكود عند إضافة نموذج جديد مثل TE DN.

## 3. أنواع البيانات عند إضافة عمود (جواب سؤال القوائم المنسدلة)
نعم، وهو مدمج في نافذة «إضافة عمود» نفسها (الطلب [#132](#132)): عند الإنشاء تختار نوع البيانات:
نص قصير، نص طويل، رقم، مبلغ بالعملة، نسبة، تاريخ، تاريخ ووقت، نعم/لا، **قائمة منسدلة** (اختيار واحد)، قائمة متعددة الاختيار، موظف، عدة موظفين، موقع، جهة خارجية، بند مستودع، بريد أو هاتف، رابط، **مستند** (ينشئ خانة مستند في المكتبة تلقائياً)، وحقل محسوب للقراءة فقط.
- عند اختيار «قائمة» تختار قائمة موجودة أو تنشئ قائمة جديدة وقيمها من النافذة نفسها، وتبقى القيم قابلة للتعديل لاحقاً.
- يمكن إضافة شروط: إلزامي، حد أدنى وأعلى، نمط، قيمة افتراضية.

## 4. تحسين العرض الأفقي (الجداول)
مكوّن جدول موحد يُستخدم في المواقع والسجلات وقسم المستندات:
- صف عناوين بلون هادئ مريح وثابت عند التمرير، وتظليل متناوب للصفوف، وتمييز الصف عند المرور.
- توسعة الأعمدة تلقائياً لتلائم النص (بحد أدنى وأعلى)، وتغيير العرض بالسحب ويُحفظ لكل مستخدم.
- تثبيت أول الأعمدة (Site ID والاسم)، وكثافة عرض (مريح أو مضغوط)، وألوان مناسبة للوضع الليلي واتجاه RTL.

## 5. إدارة الأعمدة من داخل الجدول نفسه
عند فتح جزئية (مثلاً الاستحواذ) تظهر بياناتها جدولاً بكل الأعمدة، ومن رأس أي عمود:
- إضافة عمود قبله أو بعده، سحب العمود ونقله، إعادة تسميته، حذفه (بالقاعدة)، إخفاؤه.
- **التمييز**: الإخفاء والترتيب الشخصي يخصان المستخدم فقط؛ أما الإضافة والحذف والترتيب العام فهي للمسؤول وتنعكس على الجميع وعلى القوالب.
- الأعمدة المرتبطة بمهام سير العمل تفتح من رأسها روابط المهمة واعتمادياتها في محرر سير العمل.

## 6. تحديث القوالب تلقائياً
- أي إضافة أو تعديل أو حذف لعمود يرفع رقم إصدار الحقول ويعيد توليد القوالب فوراً (موجود جزئياً، يُستكمل لكل السجلات).
- **مرونة أكبر في الرفع (تعديل مقترح للقاعدة الحالية)**: بدل رفض قالب بإصدار قديم، يُقبل إذا أمكن مطابقة أعمدته برموزها المخفية: الأعمدة المحذوفة تُتجاهل مع تنبيه، والجديدة تبقى فارغة، ويُرفض فقط إذا تغير معنى عمود (تغيير نوعه). يظهر للمستخدم ملخص قبل التأكيد.

## خطة التنفيذ (طلبات دمج صغيرة متتابعة)
| الترتيب | الطلب | المحتوى |
|---|---|---|
| 1 | إصلاح main | الاختباران المرتبطان بالتاريخ (الدعوات، تذكير العطل Q84) |
| 2 | [#132](#132) | إدارة الأعمدة وأنواع البيانات والقوائم، الإدارة من رأس الجدول، تحديث القوالب والرفع المرن |
| 3 | الجدول الموحد | تحسين العرض الأفقي للمواقع والسجلات (واجهة فقط) |
| 4 | قسم المستندات | الجدول المركزي، البحث بعدة Site IDs، الإجراءات الجماعية، إعدادات المواقع، أماكن المستندات في الإعدادات |
| 5 | محرك التوليد | تنفيذ `/generated-forms`: العرض بـ Chromium، الربط، الجاهزية، الترقيم، QR، الإلغاء، والمعالج |
| 6 | توسعة التوليد | نماذج document-editor، التوليد الجماعي، نماذج TE |
| 7 | فجوتا #131 | تحديد المهمة التي تغلق المعلم، وشروط البوابة بالتواريخ |

الأرقام (الترحيل، CHANGELOG، العقد) تُحجز لكل طلب عند بدئه لتجنب التعارض. كل طلب يحفظ تقدمه في قائمة «## Progress» بوصفه.

## قرارات افتراضية (يمكن للمالك تغييرها)
1. القالب القديم يُقبل بالمطابقة بدل الرفض (البند 6).
2. الإخفاء شخصي، والإضافة والحذف والترتيب العام للمسؤول (البند 5).
3. صيغة النماذج HTML الآن وÙØ­Ø±Ø± Ø§ÙÙØ³ØªÙØ¯Ø§Øª لاحقاً؛ الإخراج PDF وÙØ­Ø±Ø± Ø§ÙÙØ³ØªÙØ¯Ø§Øª وØ¬Ø¯ÙÙ Ø¨ÙØ§ÙØ§Øª.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | 1a Documents hub grid: sites as rows, document slots as columns grouped by stage, status per cell | GET /documents/grid, grid.service.ts; documents.test.tsx |
| 2 | 1b Status set includes generatable-now and blocked-with-reason | documents.service.ts slot statuses (not_required, in_review, approved, ...) and library forms preview/generate |
| 3 | 1c Advanced search: paste many Site IDs, filters, saved column choice | GET/PUT /documents/grid/view; documentSearchIndex.test.tsx |
| 4 | 1d Cell actions: view, download, upload new version, generate, print, version log | documents.controller.ts; library generate; version history in DocumentsService |
| 5 | 1f Per-site settings: mark not required with reason, extra slot, move wrongly uploaded file | POST /sites/{id}/document-overrides, /document-overrides/{id}/revert, POST /files/{id}/move |
| 6 | 1g Global library settings: create type, places, move, rename, delete-or-disable rule | POST /document-library/{id}/delete in grid.controller.ts; document-library.test.ts |
| 7 | 2a Generate wizard: choose type, sites, date and extra fields | /library/forms, /library/forms/{id}/preview, /library/forms/{id}/generate |
| 8 | 2c Preview filled from site, warehouse and responsibility matrix data, missing fields highlighted | POST /library/forms/{id}/preview; render.ts bindings |
| 9 | 2g Template admin: upload template, mapping editor binding fields incl. new columns, approve and retire | /library/form-templates, /html, /approve, /retire; TemplateMapping page |
| 10 | 3 Data types on add-column: text, long text, number, currency, percent, date, datetime, yes/no, dropdown, multi-select, employee(s), site, external party, warehouse item, email/phone, link, document, computed; list pick or create; constraints | components/ColumnDialog.tsx COLUMN_TYPES; migration 0095 and rcol_eff_type |
| 11 | 4 Unified table: sticky header, zebra, hover, auto width, resize saved per user, pinned first columns, density, dark and RTL | components/StandardTable.tsx, TableKit.tsx, lib/tablePrefs.ts (order, hidden, width, density, pinned) |
| 12 | 5 Column management from the table header: add before/after, drag, rename, delete, hide; personal hide vs admin global | components/GridColumnAdmin.tsx, TableKit.tsx |
| 13 | 6a Templates regenerate on any column change (field version bump) | templates/import.service.ts field-version handling; openapi template version entries |
| 14 | Plan item 1: fix main date tests | merged (date tests no longer listed as failing; user-invitations.test.ts exists) |
| 15 | Plan items 2, 3, 4, 7: column admin, unified table, documents hub, wf-gaps | see rows 1a to 5 and the workflow file |
