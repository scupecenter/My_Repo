## 2026-12-12: شروط التنبيه المتقدمة للتقارير (الترحيل 10320)

### التقارير
- شرط تغيّر نسبي: نسبة زيادة/نقصان عن التشغيل السابق مع اتجاه قابل للضبط وحد أدنى للقيمة المطلقة؛ التشغيل الأول يسجّل القيمة بلا إصابة.
- شروط متعددة بعوامل و/أو (حتى 10 شروط و3 مستويات) مع تقييم قصير المدى وسجل إصابة يسرد الشروط المحققة فقط وزر اختبار الشروط على آخر قيمة محفوظة.
- تنبيه على عرض محفوظ: ربط التنبيه بعرض محفوظ بدل التقرير الكامل؛ حذف العرض يوقف التنبيه مع إشعار مالكه.
- ترحيل تلقائي من الشرط الواحد القديم إلى مجموعة بشرط واحد.

## 2026-12-12: Advanced report alert conditions (migration 10320)

### Reports
- Relative-change condition: % increase/decrease vs the previous run, with a configurable direction and a minimum absolute value; the first run records the value with no hit.
- Multiple conditions joined by and/or (up to 10 conditions, 3 levels) with short-circuit evaluation, a hit log naming only the conditions that fired, and a test-conditions button against the last stored value.
- Alert on a saved view: link the alert to a saved view instead of the whole report; deleting the view pauses the alert and notifies its owner.
- Automatic migration from the legacy single condition to a one-condition group.
