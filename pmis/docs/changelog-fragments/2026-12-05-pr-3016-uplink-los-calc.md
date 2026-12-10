## 2026-12-05: موقع الربط ونتيجة LOS محسوبان (D30)
**إضافة**
- «موقع الربط» (Uplink Site) و«نتيجة LOS» في سجل RF & Design و«MW Uplink Site» في سجل As-Built تُحسب ولا تُكتب: الأول من «MW Far-end Site» في RF & Design، والثانية من «MW LOS Check» للمرشح المحدد (Selected = Yes) في الاستحواذ. تظهر في السجل بقسم رمادي للقراءة فقط (الترحيل 5134، الدالة `rf_design_calc`).
- تغذية RF & Design تملأ عمود «Uplink Site» في الموقع من الموقع الطرفي المعتمد فقط حين يكون العمود فارغاً (لا تُستبدل قيمة مكتوبة ولا N/A)، ويُملأ مرة واحدة ما هو فارغ حالياً.
**أمان**
- لا جدول ولا عمود ولا مشغل جديد ولا توسيع صلاحيات؛ الحساب عند القراءة وبمناطق المستخدم.


## 2026-12-05: Uplink Site and LOS Result are calculated (D30)
**Added**
- Uplink Site and LOS Result in the RF & Design register, and MW Uplink Site in the As-Built register, are calculated, not typed. Uplink Site comes from MW Far-end Site in RF & Design. LOS Result comes from MW LOS Check of the selected candidate (Selected = Yes) in Acquisition. They show in the register as grey read-only fields (migration 5134, function `rf_design_calc`).
- The RF & Design feed fills the site's Uplink Site column from the approved far-end site only when the column is empty (a typed value or N/A is never replaced). What is empty now is filled once.
**Security**
- No new table, column or trigger and no wider permissions. The calculation runs at read time within the user's regions. The door refuses a session with no signed-in actor.
