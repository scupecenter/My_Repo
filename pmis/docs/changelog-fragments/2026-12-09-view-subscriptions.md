## F10: الاشتراك في عرض محفوظ (إشعار عند التغيير أو ملخص يومي) / Subscribe to a saved view

### إضافة
- جدول `view_subscriptions` (الترحيل 9523، النسخة المطابقة `db/sql/202701021241_view_subscriptions.sql`): اشتراك الشخص في عرض يستطيع قراءته، بنمطين: `changes` (إشعار داخل التطبيق عند صدور نسخة جديدة من العرض من شخص آخر) و`digest` (إشعار واحد يوميًا يجمع العروض التي تغيّرت). Table `view_subscriptions`: own rows only (row security), written only through the doors `vs_subscribe`, `vs_unsubscribe` and `vs_seen`.
- الواجهة: `PUT` و`DELETE /saved-views/{view_id}/subscription` و`POST /saved-views/{view_id}/subscription/seen` و`GET /me/view-subscriptions` (العقد 0.15.9523). في شريط العروض: زر اشتراك، واختيار النمط، وعلامة «تغيّر منذ آخر فتح له» بجانب اسم العرض.
- خطوة الملخص اليومي `view_digest_notify()` في المهمة الدورية بجانب الملخص اليومي، وهي داخل التطبيق فقط وآمنة للتكرار. The daily job step is in-app only and safe to repeat.

### قرارات
- «تغيّر العرض» يعني تغيّر تعريفه (رقم النسخة)، لا تغيّر الصفوف التي يعرضها؛ لا يُشغَّل أي عرض لشخص آخر ولا يُكشف أي صف.
- مسح البيانات: `KEEP` (تفضيل شخصي بجوار `saved_views`)، مع صفّ في `docs/ops/data-reset.md` وصلاحية `pmis_reset_owner` ومنع الكتابة المباشرة عن `sham_app` و`pmis_app`.
- لا بريد إلكتروني ولا دور ولا مفتاح صلاحية جديد ولا توسيع في الوصول: العرض الذي يفقد الشخص حق قراءته يخرج من قائمته ولا يرسل له شيئًا.
