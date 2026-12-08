# حالة دمج المقاول لا يكتبها دور التطبيق على مستوى العمود

أضيف في app_grants.sql سحب صلاحية UPDATE على الأعمدة merged_into_party_id وmerged_at وmerged_by من جدول external_parties لدور pmis_app فقط، كما في #3463 للمواقع. الكتابة تبقى عبر admin_merge_contractors (مالكها pmis_definer). تشديد فقط، لا منح جديد ولا تغيير في الصلاحيات. التحقق: لا يملك pmis_app أي صلاحية UPDATE على هذه الأعمدة الثلاثة.
