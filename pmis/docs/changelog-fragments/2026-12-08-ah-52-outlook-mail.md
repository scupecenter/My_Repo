## AH-52: outbound mail through Microsoft 365 (Outlook)

With `MAIL_PROVIDER=outlook` the outbox worker sends through Microsoft Graph `sendMail` instead of the SMTP relay. The app registration needs the application permission `Mail.Send`; settings are `OUTLOOK_TENANT_ID`, `OUTLOOK_CLIENT_ID`, `OUTLOOK_CLIENT_SECRET`, `OUTLOOK_SENDER` and `OUTLOOK_TIMEOUT_MS`. The secret never reaches a log or a screen. The mail channel screen shows which provider is in use, and switching provider changes the settings fingerprint, so the channel reads "Not yet verified" until a test mail goes out. SMTP stays the default. No table, permission key, role or grant change. Tests: `outlook-mail.test.ts`, `mail.test.ts`.

## AH-52: البريد الصادر عبر Microsoft 365 (Outlook)

عند ضبط `MAIL_PROVIDER=outlook` يرسل عامل صندوق الصادر عبر Microsoft Graph `sendMail` بدل خادم SMTP. يحتاج تسجيل التطبيق إلى صلاحية التطبيق `Mail.Send`، والإعدادات هي `OUTLOOK_TENANT_ID` و`OUTLOOK_CLIENT_ID` و`OUTLOOK_CLIENT_SECRET` و`OUTLOOK_SENDER` و`OUTLOOK_TIMEOUT_MS`. لا يظهر السر في أي سجل أو شاشة. تعرض شاشة قناة البريد المزوّد المستخدم، وتغيير المزوّد يغيّر بصمة الإعدادات فتظهر القناة «غير مُتحقَّق منها» حتى يُرسل بريد اختبار. يبقى SMTP هو الافتراضي. لا تغيير في الجداول أو مفاتيح الصلاحيات أو الأدوار أو المنح. الاختبارات: `outlook-mail.test.ts` و`mail.test.ts`.
