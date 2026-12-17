## security: internal settings readers are no longer callable by the application role

### أمان
- سحب صلاحية التنفيذ من دور التطبيق عن 35 دالة قراءة داخلية للإعدادات (صفحة الدخول، مفاتيح المرور، أقفال الأمان، وصول الضيف، رموز API، الاستيراد، لوحات المتابعة وغيرها). تبقى الأبواب التي تستدعيها تعمل كما هي. لا تغيير في أي دالة.

### Security
- EXECUTE is revoked from the application roles on 35 internal settings readers (login page, passkeys, security locks, guest access, API tokens, imports, dashboards and others). The doors that call them keep working. No function body changes.
