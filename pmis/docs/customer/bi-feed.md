# Report feed for business intelligence tools (EN / AR)

## English walkthrough

The system can offer a read-only feed of report data to a business intelligence tool. It is off by default.

1. A System Admin switches the feed on in Settings, through the audited admin save. The setting holds the on or off switch, a row cap per call (1000 by default) and the owner accounts that may read.
2. A separate token scope, `reports:bi_read`, is carried on its own. It is issued only to a named account, and only while the feed is on.
3. A gate checks every call, and every read leaves an audit entry. No new table, view, role or permission key is added.
4. Daily call budget. The same setting has a daily budget of calls, from 0 to 100000. 0 means no budget, and that is the default. When a budget is set, the gate counts the owner's reads of the day (in UTC) from the audit log and refuses further calls with `rate_limited` until midnight UTC. The datasets endpoint `/bi/datasets` shows the budget (`daily_budget`) and the use so far (`daily_used`).

## الشرح بالعربية

يمكن للنظام تقديم موجز للقراءة فقط لبيانات التقارير إلى أداة ذكاء الأعمال. وهو مطفأ افتراضيًا.

1. يشغّل مدير النظام الموجز من الإعدادات عبر حفظ الإدارة المدقَّق. يحمل الإعداد مفتاح التشغيل وسقف الصفوف لكل نداء (1000 افتراضيًا) وحسابات المالك المسموح لها بالقراءة.
2. نطاق رمز منفصل `reports:bi_read` يُحمل وحده. ولا يصدر إلا لحساب مسمّى، وفقط ما دام الموجز يعمل.
3. بوابة تفحص كل نداء، وكل قراءة تترك قيد تدقيق. لا يُضاف جدول ولا عرض ولا دور ولا مفتاح صلاحية جديد.
4. موازنة النداءات اليومية. في الإعداد نفسه موازنة يومية للنداءات من 0 إلى 100000، والقيمة 0 تعني بلا موازنة وهي الافتراضية. عند ضبط موازنة تحسب البوابة قراءات المالك خلال اليوم (بالتوقيت العالمي UTC) من سجل التدقيق وترفض النداءات التالية بالرمز `rate_limited` حتى منتصف الليل UTC. وتعرض نقطة `/bi/datasets` الموازنة (`daily_budget`) والمستخدم حتى الآن (`daily_used`).
