## 2026-11-29 (S-4): تقوية الخادم في المثبّت
**أمان**
- المثبّت في الوضع غير التفاعلي يفعّل جدار ufw افتراضياً (SSH والويب فقط)، ويثبّت التحديثات الأمنية التلقائية unattended-upgrades وخدمة fail2ban على SSH، مع مخرج HARDENING=off وUFW=off للخوادم التي تُدار بطريقة أخرى.
- nginx لا يُظهر إصداره (server_tokens off)، وTLS يقتصر على الشيفرات الحديثة مع تذاكر الجلسة مطفأة وتثبيت OCSP لشهادات Let's Encrypt، وحجم الطلب لكل مسار (1MB لتسجيل الدخول).
- الملخّص النهائي يوصي بإيقاف الدخول بكلمة المرور عبر SSH بعد نجاح الدخول بالمفتاح.
- Also: `SSHD_ENFORCE_KEYS=on` optionally turns SSH password sign-in off, with lockout guards (key check, config backup, `sshd -t` before applying, one-file rollback). Off by default.
