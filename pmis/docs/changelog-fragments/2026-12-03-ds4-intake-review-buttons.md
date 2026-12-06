## DS-4: the intake review queue uses Button and StatusChip (no migration)

The data intake review queue (Settings > Template mapping > review) now builds its buttons from the DS-4 `Button` and its decision chip from `StatusChip`, with the same test ids, the same disabled rules and the same look (the primitives wrap the same `.btn` and `.chip` classes). The stage button stays the form submit; the status tabs keep their tab role.

### قرارات
- شاشة مراجعة الاستيراد (قائمة المراجعة في ربط القوالب) تستخدم مكوّن Button للأزرار وStatusChip لشارة القرار بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس قواعد التعطيل ونفس الشكل؛ زر الترحيل يبقى زر إرسال النموذج، وتبويبات الحالة تبقى بدور tab.
