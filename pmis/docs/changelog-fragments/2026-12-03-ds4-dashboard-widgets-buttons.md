## DS-4: the dashboard widgets editor uses Button (no migration)

The dashboard widgets editor now builds its twelve buttons (open the editor, move up/down/left/right, width, save, discard, reset, save template, apply template, delete template) from the DS-4 `Button`, with the same test ids, aria labels, disabled rules and look (the move and delete buttons are ghost, save keeps its accent class). No data or permission change.

### قرارات
- محرر عناصر لوحة المتابعة يستخدم مكوّن Button لأزراره بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس قواعد التعطيل ونفس الشكل؛ أزرار النقل والحذف ghost والحفظ يبقى بلونه المميز. لا تغيير في البيانات أو الصلاحيات.
