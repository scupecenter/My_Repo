# خطة بناء المزايا بعد البحث المتقدم (2026-11-14)

Status (checked against main 2026-12-09): 14 of 26 points executed, 12 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- F7 Burnup, burndown per milestone, CFD from weekly snapshots: no burnup, burndown or CFD in code
- F8 Named baselines (immutable snapshot, step-up) and read-only Gantt: a site Gantt exists (web SiteGantt); no named immutable baseline found
- F9 Weighted S-curve, forecast (optimistic, pessimistic) and BEI: S-curve and forecast built (db/sql/299_dash_ops_scurve.sql, 1190_curve_source.sql); BEI not found
- F10 View and digest subscriptions (internal mail), "view changed" marker: no view subscription code
- F11 Rollup and lookup read fields, table quality checks (DCMA warnings): rollup only in site-complexity; no DCMA checks
- F12 Bulk actions, two-level sort, inspection templates and re-inspection, site QR: site QR built (web SiteQr); two-level sort, inspection templates and re-inspection not found (partial)
- F13-2 Swap and relocation table by scenario: not verified in dashboard code
- F13-7 Missing filters: phase, batch, type, owner: not verified as dashboard filters
- F13-8 Site timeline with baseline and deviation: depends on F8, not built
- Default: RSL threshold 3 dB as a setting: no RSL setting found in api or db
- Default: DCMA thresholds (5 percent, BEI 0.95, FS 90 percent): no DCMA code
- Deferred list (workload by contractor, readiness warning, weekly inspection questions, others): deferred by the plan; not built as a set


Status (checked against main 2026-12-04): historical record (brief, review or proposal for a point in time). It makes no build claim to check; the code is the current truth.

المراجع: تقرير البحث المتقدم (في المحادثة، 2026-11-14)، و`2026-11-14-features-review.md`، و`2026-11-14-dashboard-review.md`.
القاعدة: لا يُحذف أي شيء موجود أو متفق عليه؛ إضافات وتطوير فقط. كل ما يلي للقراءة أو يفتح الإجراء القائم، ولا يغيّر حالة أو مسؤولاً أو تاريخاً، ولا يدخل تصدير Master.

## ترتيب البناء (طلب دمج لكل بند، الأول فالأول)
| # | البند | الحجم | يعتمد على |
|---|---|---|---|
| F1 | جدول انتقالات الحالة المعتمدة (تعبئة رجعية من سجل التدقيق) + زمن البقاء في الحالة | S | - |
| F2 | «الكرة عند من» مع المدة + عرض تجاوز SLA بأيام العمل (أخضر، كهرماني، أحمر) + علامة التحديث القديم | S | F1 |
| F3 | منشئ فلاتر AND/OR (مستويان) داخل العروض المحفوظة، بقائمة بيضاء للحقول وترجمة في الخادم، ومشاركة مع مستخدم أو دور أو منطقة | M | F1 |
| F4 | البحث الشامل Ctrl+K بتطبيع عربي (pg_trgm وunaccent وعمود بحث مفهرس) ولصق عدة Site IDs | M | - |
| F5 | كانبان المواقع حسب المعلم (قراءة فقط، مسارات حسب المنطقة أو المقاول، تقادم بأيام العمل، WIP تحذيري) + كانبان المهام حسب حالة الاعتماد (الإفلات يفتح الإجراء القائم فقط) | M | F3 |
| F6 | لوحة القيادة بثلاثة أقسام: PMO والإدارة، متابعة CW، متابعة TE، بطبقة مؤشرات موحدة وتبويب افتراضي حسب الدور، مع تشغيل متوازٍ للوحة الحالية | M | - |
| F7 | Burnup وBurndown لكل معلم وCFD من اللقطات الأسبوعية (النطاق يتغير فقط عبر Change Control) | M | خط أساس مسمّى |
| F8 | خطوط أساس مسمّاة (لقطة غير قابلة للتعديل بـ step-up) + Gantt للقراءة فقط (خط أساس، أسهم FS، انحراف بأيام العمل، المهمة القائدة، RTL) | L | - |
| F9 | منحنى S الموزون + التنبؤ للقراءة (نطاق تفاؤلي وتشاؤمي من آخر 8 لقطات) + BEI | M | F7، F8 |
| F10 | اشتراكات العروض والملخصات (بريد داخلي فقط) + مؤشر «تغيّر العرض» | M | F3 |
| F11 | حقول Rollup/Lookup للقراءة من السجلات إلى الموقع + فحوص جودة الجدول (تحذيرات DCMA المناسبة فقط) | M | - |
| F12 | الإجراءات الجماعية (كل سجل يُدقق منفرداً ويمر بـ L1/L2) + الفرز بمستويين + قوالب الفحص وإعادة الفحص + رمز QR للموقع | M | - |
| لاحقاً | عبء العمل حسب المقاول، مصفوفة المخاطر 5×5، المناطق كمحفظة، تحذير جاهزية الصرف، أسئلة الفحص الأسبوعي، قائمة القرارات المرتبة، فلاتر اللوحة الناقصة (المرحلة، الدفعة، النوع، المالك) | - | - |

## مرفوض صراحة
إعادة الجدولة التلقائية، التأخر السالب، سحب أشرطة Gantt أو إنشاء اعتماديات منه، أتمتة تغيّر الحالة أو المسؤول أو التاريخ، وكلاء الذكاء الاصطناعي، اعتماد متعدد الخطوات خارج L1/L2، بوابات الأطراف الخارجية، حقول مرآة قابلة للكتابة العكسية، تسوية الموارد، النسب الذاتية كمصدر رسمي.

## قرارات المالك (2026-11-15)
- اعتمد المالك البنود F1 إلى F12 كلها، ونواقص اللوحة المرجعية، وتحسينات اللوحة، وفوّض القرارات المفتوحة للأنسب.
- القيم الافتراضية المعتمدة (كلها إعدادات يغيّرها المسؤول دون كود):
  - عتبة RSL: 3 dB (الأحوط)، وتظهر كإعداد.
  - نافذة حساب السرعة والتنبؤ: آخر 8 أسابيع (تطابق توصية البحث وتخفف تذبذب أسابيع العطل).
  - مصفوفة المخاطر 5×5: منخفض 1 إلى 4، متوسط 5 إلى 9، مرتفع 10 إلى 16، حرج 20 إلى 25.
  - عتبات DCMA: 5% للتأخر الموجب، وBEI أقل من 0.95، وFS لا تقل عن 90%؛ تحذيرات فقط وليست مؤشرات رسمية.
  - SLA في اللوحة: العدد مع الوسيط والمئين 85.
- إضافات اللوحة المعتمدة (F13، بعد F6 مباشرة):
  1. لوحة جودة البيانات.
  2. جدول الاستبدال والنقل حسب السيناريو.
  3. مصفوفة المخاطر 5×5 وأعلى المخاطر المفتوحة.
  4. بطاقة القرارات المرتبة بوسمي «تصرّف الآن» و«راقب» بأوزان اللوحة المرجعية.
  5. الوسيط والمئين 85 لـ SLA.
  6. ورقة لوحة قابلة للطباعة A4 أفقياً.
  7. الفلاتر الناقصة: المرحلة، الدفعة، النوع، المالك.
  8. الجدول الزمني للموقع مع خط الأساس والانحراف (يُبنى مع F8).

## Done (verified 2026-12-09)

- F1 State transition table (back-filled from audit) and time in state: db/sql/097_status_transitions.sql
- F2 Ball-in-court with duration, SLA band in working days, stale-update flag: db/sql/115_f2_ball_in_court.sql
- F3 AND/OR filter builder in saved views, field allow-list, share to user, role or region: db/sql/064_p10_saved_views.sql; web api/views.ts, components/ChoiceList.tsx; migration 0138
- F4 Global search with Arabic normalisation (trigram, unaccent, indexed column): db/sql/098_global_search.sql; api/src/search/*. Paste of several Site IDs not verified
- F5 Site kanban by milestone and task kanban by approval state: migration 0118_f5_kanban; web kanbanBoards.test.tsx
- F6 Dashboard in three sections (PMO, CW follow-up, TE follow-up), role default tab: api/src/dashboard/*; db/sql/1219_dash_tab_activities.sql
- F13-1 Data quality card: api/src/dashboard/dashboard-extras.service.ts
- F13-3 5x5 risk matrix and top open risks: api/src/dashboard/dashboard-extras.rules.ts
- F13-4 Ranked decisions card (Act now, Watch): dashboard-extras.rules.ts; api/test/dashboard-extras.rules.test.ts
- F13-5 SLA median and 85th percentile: db/sql/1379_dashboard_flow.sql, 107_dashboard_settings.sql
- F13-6 Printable A4 landscape dashboard sheet: api/src/pdf/pdf.service.ts (landscape), db/sql/810_dash_ops_compare.sql
- Default: velocity and forecast window of the last 8 weeks: db/sql/571_forecast_window.sql, 544_region_forecast.sql
- Default: 5x5 risk bands: dashboard-extras.rules.ts
- Default: SLA count with median and 85th percentile: db/sql/1379_dashboard_flow.sql
