## 2026-12-07: أسماء التثبيت الجديدة (المرحلة S7): sham بدل gsdn-pmis
**تغيير**
- مستخدم الخدمة `sham` وخدمات `sham-api` و`sham-minio` ومؤقتات `sham-db-*` و`sham-files-backup`، والمجلدات `/etc/sham` و`/var/lib/sham` و`/var/backups/sham` و`/usr/local/lib/sham` و`/opt/sham` و`/var/www/sham` و`/etc/ssl/sham`، وملف الإعدادات `/etc/sham/sham.env`، وموقع nginx `sham`.
- متغيرات البيئة الجديدة: `SHAM_DEMO` و`SHAM_SKIP_PRE_UPDATE_BACKUP` و`SHAM_UNATTENDED` و`SHAM_DB_PORT` و`SHAM_DB_NAME`. الأسماء القديمة ما زالت تُقرأ مع تحذير بأنها مهملة، والمثبّت يكتب الجديد فقط.
- اسم قاعدة البيانات الافتراضي للتثبيتات الجديدة `sham`؛ التثبيت القائم يحتفظ باسم قاعدته. مقطع pgBackRest للخادم المهاجَر يبقى باسمه.
**إضافة**
- `migrate-layout.sh`: يهاجر التثبيت القائم في مكانه ولا يعيد بناءه (يوقف الخدمات القديمة، يعيد تسمية المستخدمين، ينقل المجلدات ولا ينسخها، يكتب الوحدات بأسمائها الجديدة، ينقل موقع nginx وخطاف certbot). يبقى رابط رمزي عند كل مسار قديم لإصدار واحد. يعمل تلقائيًا من `update.sh` و`install-ubuntu.sh`، وتشغيله مرة ثانية لا يغيّر شيئًا. اختباره: `test-migrate-layout.sh`.
