## security: marketplace_requests_expire checks for a signed-in person

### أمان
- خطوة انتهاء صلاحية طلبات السوق الداخلية تتحقق الآن من وجود مستخدم مسجّل الدخول قبل التنفيذ. لا تغيير في سلوك الأبواب التي تستدعيها.

### Security
- The internal expiry step of the marketplace requests now refuses a session with no signed-in person. The doors that call it are unchanged.
