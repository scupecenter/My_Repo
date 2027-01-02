## FT-01: Field records and task completion work offline

On the Field screen a new Records tab lets a field user enter register records and complete tasks with no signal. Each entry is stored on the phone, in a database kept per user, and sent through the existing outbox when the connection returns. The service worker never caches API answers, so no data of one user is served to another on a shared phone. Nothing is added to the server: no table, endpoint, permission key, role or grant change. Tests: `fieldOffline.test.ts`.

## FT-01: السجلات وإنجاز المهام في الحقل تعمل دون اتصال

في شاشة الحقل تبويب جديد للسجلات يتيح للمستخدم الميداني إدخال سجلات السجلات وإنجاز المهام دون إشارة. يُحفظ كل إدخال على الهاتف في قاعدة بيانات خاصة بكل مستخدم، ويُرسل عبر صندوق الصادر الحالي عند عودة الاتصال. لا يخزّن عامل الخدمة إجابات الواجهة البرمجية أبدًا، فلا تُعرض بيانات مستخدم على مستخدم آخر في هاتف مشترك. لا إضافة على الخادم: لا جدول ولا نقطة نهاية ولا تغيير في مفاتيح الصلاحيات أو الأدوار أو المنح. الاختبارات: `fieldOffline.test.ts`.
