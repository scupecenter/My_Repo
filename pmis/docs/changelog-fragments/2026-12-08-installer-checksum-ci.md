## 2026-12-08: CI checks the migration checksum scripts of the installer
**CI only. No runtime change, no schema change.**

## العربية
**فحوص فقط.** سكربتات بصمة الترحيلات في المثبّت (`migration-checksums.sh` و`verify-migration-checksums.sh` و`test-migration-checksums.sh`) صارت ضمن فحص بناء الصياغة (`bash -n`) وفحص shellcheck في CI، وصار اختبار `test-migration-checksums.sh` خطوة مستقلة في CI (يغطي التسجيل الأول والتطابق والإيقاف عند تغيّر ملف وتخطّي ترحيل غير مشحون ووضع التحقق فقط، على ملفات مؤقتة). لا تغيير في سلوك المثبّت ولا في قاعدة البيانات.
