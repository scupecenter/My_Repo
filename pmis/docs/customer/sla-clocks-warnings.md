# SLA clocks per register, warnings and escalation (EN / AR)

## English walkthrough

1. A clock per register: an admin sets a clock on one register (the register, the start date field, the required field, and the number of working days). The clock runs on current, not voided records whose start field is a date and whose required field is empty.
2. Breach: when the time runs out, the record holder gets one SLA breach notice per clock run.
3. Warning before breach: at a share of the time (80% by default) the record or step holder gets one notice, only while the time has not ended.
4. Escalation when late: after a set number of days past the end (one by default) the team leads of the region are told, or the admins when there is none. It applies to steps with an SLA rule and to records with a clock.
5. Not started: an open step nobody started after a share of its SLA (50% by default) notifies the step holder and the region team leads, once per opening.
6. Missing attachment: a started step still missing a required attachment after a share of its SLA notifies its holder, once.
7. Issues and purchase orders get an SLA only through a clock the admin sets on their register. No default clock is seeded.

## Settings
Settings, the SLA tab: the clock per register, the warning share, the escalation days, the not started share and its recipients. Everything off by default.

## Notes
Notices only: nothing changes a record, task or date. No new permission.

## الشرح بالعربية

1. ساعة لكل سجل: يحدد المسؤول ساعة على سجل معين (السجل، حقل تاريخ البداية، الحقل المطلوب، وعدد أيام العمل). تسري على السجلات الحالية غير الملغاة التي حقل بدايتها تاريخ وحقلها المطلوب فارغ.
2. الخرق: عند انتهاء المدة يصل صاحب السجل تنبيه خرق واحد لكل تشغيل للساعة.
3. التحذير قبل الخرق: عند بلوغ نسبة من المدة (80% افتراضيًا) يصل صاحب السجل أو الخطوة تنبيه واحد، ما دامت المدة لم تنتهِ.
4. التصعيد عند التأخر: بعد عدد أيام محدد من انتهاء المدة (يوم واحد افتراضيًا) يُخطر قادة الفرق في المنطقة، وإن لم يوجد فالمسؤولون. ينطبق على الخطوات ذات قاعدة اتفاقية الخدمة وعلى السجلات ذات الساعة.
5. لم تبدأ: خطوة مفتوحة لم يبدأها أحد بعد نسبة من مدتها (50% افتراضيًا) تُخطر صاحب الخطوة وقادة فرق المنطقة، مرة لكل فتح.
6. مرفق ناقص: خطوة بدأت ولا يزال ينقصها مرفق إلزامي بعد نسبة من مدتها تُخطر صاحبها، مرة واحدة.
7. البلاغات وأوامر الشراء تحصل على اتفاقية خدمة فقط عبر ساعة يضبطها المسؤول على سجلها. لا تُزرع أي ساعة افتراضية.

## الإعدادات
الإعدادات، تبويب اتفاقية الخدمة: الساعة لكل سجل، ونسبة التحذير، وأيام التصعيد، ونسبة «لم تبدأ» ومستلميها. كل شيء مطفأ افتراضيًا.

## ملاحظات
للتنبيه فقط: لا يتغير أي سجل أو مهمة أو تاريخ. لا صلاحية جديدة.
