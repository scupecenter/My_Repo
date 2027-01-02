## 2026-12-09: فحص ZAP نشط موثّق محلياً
**أمان**
- صار بالإمكان تشغيل فحص ZAP النشط وهو موثّق بالدخول على نسخة تجريبية محلية (أداة `tools/zap/authenticated-scan.mjs`): يضبط سياق ZAP بتسجيل الدخول JSON ووضع المستخدم المفروض، فيهاجم الفاحص نقاط الAPI وهو مسجّل دخوله. نتيجة أول تشغيل: صفر تنبيهات عالية ومتوسطة ومنخفضة. لا هجرة، ولا تغيير في كود التطبيق.
- EN: Authenticated active ZAP scans of a local demo instance are now possible (`tools/zap/authenticated-scan.mjs`): it sets up ZAP's JSON authentication and forced-user mode so the scanner attacks the API endpoints signed in. First run: zero high, medium and low alerts. No migration, no application code change.
