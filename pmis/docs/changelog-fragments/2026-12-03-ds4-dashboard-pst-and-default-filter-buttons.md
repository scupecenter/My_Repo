## DS-4: the per-site table card and the default-filter bar use Button (no migration)

The expand-all/collapse-all buttons of the operations dashboard per-site table, and the save/remove buttons of the default-filter bar, are now the DS-4 `Button`, with the same test ids, titles and actions. The "saved filter active" chip and the alerts-strip chips stay as they are (see below). No data or permission change.

### قرارات
- بطاقة جدول المواقع وشريط الفلتر الافتراضي في لوحة العمليات يستخدمان مكوّن Button لأزرارهما بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس السلوك؛ شارة «الفلتر المحفوظ مفعّل» تبقى كما هي (إطار بلون مميّز لا درجة مطابقة له)، وشارات شريط التنبيهات تبقى كما هي لأنها روابط بنمط شارة ولا يوجد متغيّر رابط لـ StatusChip بعد؛ لا تغيير في البيانات أو الصلاحيات.
