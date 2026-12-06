## DS-4: the activity calendar card uses Button for its period toggle (no migration)

The activity calendar card of the operations dashboard now builds its activity-type buttons (period toggle: weekly, monthly, ...) from the DS-4 `Button` (primary when active, secondary otherwise), with the same `aria-pressed` and test ids. No data or permission change.

### قرارات
- بطاقة تقويم الأنشطة في لوحة العمليات تستخدم مكوّن Button لأزرار تبديل نوع النشاط بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس aria-pressed ونفس الشكل؛ لا تغيير في البيانات أو الصلاحيات.
