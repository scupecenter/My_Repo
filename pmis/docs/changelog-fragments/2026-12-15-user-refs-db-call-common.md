EN: Move the user-reference lookup and the savepoint database-function call into common/ so documents no longer imports workflow for user names or registers for the call shape, while workflow and registers use the same shared helpers in one direction; one owner, one direction, no behaviour change.

AR:
نقل بحث مرجع المستخدم ونداء دالة قاعدة البيانات بنقطة الحفظ إلى common/ لكي لا تستورد المستندات سير العمل لأسماء المستخدمين ولا السجلات لشكل النداء، مع استخدام سير العمل والسجلات المساعدات المشتركة نفسها في اتجاه واحد؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
