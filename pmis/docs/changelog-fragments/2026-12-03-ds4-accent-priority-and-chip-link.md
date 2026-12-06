## DS-4: Button accent priority and StatusChip link variant (no migration)

`Button` gets an `accent` priority that renders the existing accent save/apply button (`btn btn-accent`), so the screens that use it can move to the primitive without changing look. `StatusChip` gets the same `to` / `href` link variant `Button` already has: the same chip classes and `data-tone` on a router link or an anchor, no behaviour change. Two new tests cover both. No data or permission change.

### قرارات
- مكوّن Button يدعم أولوية accent لأزرار الحفظ/التطبيق ذات اللون المميّز، ومكوّن StatusChip يدعم متغيّر الرابط (to/href) كما في Button.

### تعديل
- نفس الأصناف والشكل الحالي تماماً؛ لا تغيير في البيانات أو الصلاحيات.
