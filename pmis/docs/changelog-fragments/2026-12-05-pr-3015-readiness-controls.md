## 2026-12-05: جاهزية التغيير وجاهزية ITP وعلم الحجب في الجودة (D33)
**إضافة**
- جاهزية التغيير (Change Ready) وجاهزية ITP (ITP Ready) في سجل الجاهزية والتسليم تُحسبان ولا تُكتبان: الأولى من ضبط التغيير (لا تغيير قيد الإجراء، ولمواقع التبديل نافذة تحويل معتمدة)، والثانية من فحوص الجودة (كل نقاط التوقف Hold للموقع مُفرج عنها). تظهران رماديتين في عرض السجل (`derived.change_ready` و`derived.itp_ready`). الترحيل 5133.
- قاعدة «الحجب» في الجودة (نقطة Hold غير مفرج عنها، NCR غير مغلق، Snag مفتوح بشدة Major أو Critical أو بلا شدة) صارت دالة `quality_is_blocking` تقرأها لوحة المؤشرات في عامل صحة المشروع I؛ كانت اللوحة تقرأ قيمة لا يكتبها أحد.
**أمان**
- لا جدول ولا عمود ولا مشغل جديد ولا توسيع صلاحيات؛ الحساب عند القراءة وبمناطق المستخدم.



## 2026-12-05: Change Ready, ITP Ready and the quality blocking flag (D33)
**Added**
- Change Ready and ITP Ready in the readiness and handover register are calculated, not typed. Change Ready comes from change control (no change in progress, and an approved switch window for swap sites). ITP Ready comes from the quality checks (every Hold point of the site is released). Both show grey in the register view (`derived.change_ready`, `derived.itp_ready`). Migration 5133.
- The quality blocking rule (an unreleased Hold point, an open NCR, an open Snag of Major or Critical severity or with no severity) is now the function `quality_is_blocking`. The dashboard reads it in the project health factor I. It used to read a value nobody writes.
**Security**
- No new table, column or trigger and no wider permissions. The calculation runs at read time within the user's regions. The door refuses a session with no signed-in actor.
