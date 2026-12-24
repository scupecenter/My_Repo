## 2026-12-12 (Settings): change digests — server-side recent changes + weekly PMO summary (C2-6)

- The settings home page now shows the recent changes (last 7 days, excluding my changes) filtered on the server (GET /settings/changes, with days/exclude_mine/section and paging). The whole list is hidden from anyone without the audit read right, and a change to a setting the caller may not see is never sent.
- The weekly summary of PMO settings changes for the portfolio board is live at Dashboard > PMO settings digest: generated on demand from the audit log, grouped by setting with before/after, the actor and a deep link; empty weeks are skipped, never sent. The manual send goes through the unified notifications module (in-app or email, by the channel setting) to the board members, and every member can opt out.
- The digest's own settings (day/time/channel/recipients) live on the same page and are off by default; no new scheduler is switched on here (migration 10361, mirror db/sql/10361_pmo_settings_digest.sql; GET /settings/changes, GET/POST /pmo/settings-digest, GET/PUT /pmo/settings-digest/settings, POST /pmo/settings-digest/unsubscriptions).

## 2026-12-12 (الإعدادات): خلاصات التغييرات — آخر التغييرات بتصفية خادمية + الملخص الأسبوعي PMO (C2-6)

- صفحة الإعدادات الرئيسية تعرض الآن آخر التغييرات (آخر 7 أيام، دون تغييراتي) بتصفية على الخادم (GET /settings/changes، مع الأيام والاستثناء والقسم والترقيم). القائمة كلها مخفية عمن بلا حق قراءة التدقيق، ولا يُرسَل تغيير في إعداد لا يحق للمتصل رؤيته.
- الملخص الأسبوعي لتغييرات إعدادات PMO لمجلس المحفظة متاح في لوحة المعلومات > الملخص الأسبوعي لإعدادات PMO: يُولَّد عند الطلب من سجل التدقيق، مجمّعًا بالإعداد مع قبل/بعد والفاعل ورابط عميق؛ والأسابيع الفارغة تُتخطَّى ولا تُرسَل أبدًا. الإرسال اليدوي يمر عبر وحدة الإشعارات الموحدة (داخل التطبيق أو البريد، حسب إعداد القناة) إلى أعضاء المجلس، ويمكن لكل عضو إلغاء اشتراكه.
- إعدادات الملخص (اليوم/الوقت/القناة/المستلمون) في الصفحة نفسها ومتوقفة افتراضيًا؛ ولا مُجدوِل جديد يُفعَّل هنا (الترحيل 10361، المرآة db/sql/10361_pmo_settings_digest.sql؛ GET /settings/changes، GET/POST /pmo/settings-digest، GET/PUT /pmo/settings-digest/settings، POST /pmo/settings-digest/unsubscriptions).
