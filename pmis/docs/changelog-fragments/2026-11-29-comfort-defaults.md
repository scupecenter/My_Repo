## 2026-11-29 (N-114): إعدادات الراحة الافتراضية
**إضافة**
- إعداد افتراضي يحدده المدير لمفاتيح الراحة الثمانية (نسخ الرابط، رابط التخطي، مفاتيح الصفوف والمعاينة، خيارات الجداول، مجلدات العروض، تنزيل الرسم، صف الإجماليات، تذكّر الموضع)، ويبقى لكل شخص اختياره الخاص «على هذا الجهاز». وعند الرجوع إلى قائمة طويلة تعود إلى الموضع الذي تُركت عنده. كل شيء مفعّل افتراضيا ولا تغيير في الصلاحيات.
- مفتاح صف المجاميع `totals_row` يُقرأ ويُقبل في الخادم ضمن `ui.comfort_defaults` (في الترحيل 0876 نفسه)، والقيمة المفقودة تُقرأ مفعّلة.


## 2026-11-29 (N-114): comfort switch defaults
**Added**
- An admin sets the default of the eight comfort switches (copy link, skip link, row keys and peek, table options, view folders, chart PNG, totals row, remember scroll position) in Settings > Screens > Interface > "Default for everyone". A person keeps their own choice under "On this device" and can give it back with "Use the default". The order in force is the own choice, then the admin default, then on.
- New switch: remember my place in long lists (N-114). Back from a record or a site page restores the scroll position of the list.
- Migration 0876, contract 0.15.876: setting `ui.comfort_defaults`, read by everyone signed in, changed only by a System Admin with a reason and a step-up (audited `comfort_defaults_update`). No new table, no permission change. Everything is on by default.
- The totals row switch (`totals_row`) is read and accepted on the server inside `ui.comfort_defaults` (in the same migration 0876); a missing value reads as on.
