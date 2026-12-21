## FT-22: audit fields as system columns (migration 4262)

A register record now keeps who last changed it (`updated_by`). The column is filled by a database trigger from the signed-in actor, and from the creator where no actor exists. The register grid shows four read-only system columns: created by, created at, updated by and updated at. They are off by default and can be added from the Columns menu. Additive: no permission, role or grant change.

## FT-22: حقول التدقيق كأعمدة نظام (الترحيل 4262)

يحفظ سجل السجل الآن من غيّره آخر مرة (`updated_by`). يملأ العمود مشغّل في قاعدة البيانات من المستخدم المسجَّل، ومن المنشئ حين لا يوجد مستخدم. تعرض شبكة السجل أربعة أعمدة نظام للقراءة فقط: أنشأه، وقت الإنشاء، عدّله، وقت التعديل. هي مخفية افتراضيًا ويمكن إضافتها من قائمة الأعمدة. الإضافة لا تغيّر الصلاحيات أو الأدوار أو المنح.
