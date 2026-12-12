## Link trigger seeds and alert rule seeds (migration 8011)

The alert rules table shipped empty, so no alert kind could ever fire. Migration 8011 adds one seed rule for each of the 16 kinds of the closed catalogue. All 16 ship OFF: a rule fires only after an admin reviews its parameters and switches it on in Settings. A link trigger may now copy a text or number field as well as a date or list field (the same-type rule and the never-derived rule stay). A new or changed link is now also checked when the record is written, not only in the daily run. Everything is a notification or a proposal; no record is ever written in place. No table, permission key, role or grant change.

## بذور مشغّلات الربط وقواعد التنبيه (الترحيل 8011)

كان جدول قواعد التنبيه يُسلَّم فارغًا، فلم يكن بالإمكان أن يعمل أي نوع تنبيه. يضيف الترحيل 8011 قاعدة بذرية لكل نوع من أنواع الكتالوج المغلق الستة عشر. تُسلَّم القواعد الستة عشر كلها معطّلة: لا تعمل أي قاعدة إلا بعد أن يراجع المشرف معاملاتها ويفعّلها من الإعدادات. يمكن الآن لمشغّل الربط أن ينسخ حقلًا نصيًا أو رقميًا إلى جانب حقل التاريخ أو القائمة (تبقى قاعدة النوع المتطابق وقاعدة عدم الاشتقاق كما هي). ويُفحص كل ربط جديد أو معدَّل الآن عند كتابة السجل، لا في التشغيل اليومي وحده. كل ما سبق إشعار أو اقتراح فقط، ولا يُكتب أي سجل في مكانه. لا تغيير في الجداول أو مفاتيح الصلاحيات أو الأدوار أو المنح.
