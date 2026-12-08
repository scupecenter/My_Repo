## security: the settings readers the API calls check a signed context

### أمان
- دوال قراءة الإعدادات التي يستدعيها الـAPI (حالة المهام، إعدادات التتبع الزمني، وضع مهمة القالب، صفحة الدخول وصورها، هوية الواجهة العامة، اسم المنتج) تتحقق الآن من سياق موقّع: شخص مسجّل أو مهمة موقّعة، أو مهمة login_page / ui_public للمسارات العامة. لا تغيير في منطق الدوال.

### Security
- The settings readers the API calls (job switch, time-tracking settings, template task mode, login page and its images, public UI identity, product name) now check a signed context: a signed-in person or a signed job, or the login_page / ui_public job on the public routes. Function bodies are unchanged.
