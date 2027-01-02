## 2026-12-10: مكالمات صوتية ومرئية وجماعية داخل Connect عبر LiveKit (0.15.8064)
**إضافة**
- مكالمات داخل المحادثة الفردية والقناة والاجتماع: زر اتصال في ترويسة الرسائل والقنوات وفي صفحة الاجتماع، وصفحة مكالمة `/connect/calls/:id` مبنية على عميل LiveKit (الميجراشن 8064، المرآة `db/sql/202701021357_connect_calls.sql`). خلف المفتاح `calls.features` (مغلق افتراضيًا) مع مفاتيح فرعية لكل سطح (الفيديو، الفردي، القنوات، الاجتماعات).
- مسارات جديدة: `POST /calls` (بدء أو إرجاع المكالمة الحية)، `GET /calls/live`، `GET /calls/{id}`، `POST /calls/{id}/token` (تصكيك رمز الغرفة داخل الخدمة) و`POST /calls/{id}/end`؛ وإعدادات `GET`/`PUT /settings/calls-features` و`GET`/`PUT /settings/calls-config` (إعداد الخادم: العنوان ومفتاح API والسر).
- جدولان جديدان: `connect_calls` (سجل المكالمات: صف لكل مكالمة، مكالمة حية واحدة لكل محادثة) و`connect_calls_config` (صف إعداد واحد)؛ كلاهما definer-only مع أبواب RLS ودخولهما في خطة إعادة التعيين (KEEP).
**أمان**
- السر لا يُرجَع أبدًا (`has_secret` فقط)، يُخزَّن مشفرًا بنفس مغلف 4296، وتقرأه بوابة `calls_config_for_token` فقط عبر سياق الوظيفة الموقّع `calls_token`؛ عضوية المحادثة شرط لكل باب، وتدقيق `call_start`/`call_join`/`call_end`/`calls_config_update`/`calls_features_update`.
