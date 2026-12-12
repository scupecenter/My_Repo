## API test setup: one template database (2026-11-29)

### تعديل
- `apps/api/test/global-setup.ts`: تُبنى قاعدة قالب واحدة (`<TEST_DB_NAME>_tpl`) بتشغيل كل الـ migrations ثم `app_grants.sql` وبذرة المناطق مرة واحدة، وتُنسخ لكل قاعدة اختبار بـ `CREATE DATABASE ... TEMPLATE` (النسخ واحدة بعد الأخرى). خطوات كل قاعدة (إيقاف مكتبة المستندات، مفتاح السياق، مدير البداية) بقيت لكل نسخة وبنفس ترتيبها. تُحذف القاعدة القالب مع الباقي في نهاية التشغيل. لا تغيير في المنتج ولا في الصلاحيات ولا في الاختبارات نفسها.
- تحديث `apps/api/README.md` و`infra/README.md` و`db/README.md`.
