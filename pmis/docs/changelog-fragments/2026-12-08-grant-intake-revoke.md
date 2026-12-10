## 2026-12-08 - سحب صلاحيات جداول نماذج الاستقبال من pmis_app

### أمان
- سحب كل الصلاحيات على intake_forms و intake_submissions من pmis_app (حماية إضافية). الواجهة البرمجية لا تقرأهما مباشرة: كل الوصول عبر دوال 730 (intake_forms_json وintake_submissions_json وintake_form_save وintake_form_delete وintake_form_peek وintake_quota_wait وintake_submission_log) المملوكة لـ pmis_definer. لا جدول جديد ولا صلاحية جديدة ولا ترحيل جديد.

### إضافة
- اختبار جرد يتحقق من السحب ومن أن الخدمة لا تذكر الجدولين في أي استعلام.
