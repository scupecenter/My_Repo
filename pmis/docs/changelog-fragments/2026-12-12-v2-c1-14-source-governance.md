## 2026-12-12: حوكمة فهرس مصادر التقارير (الترحيل 10321)

### التقارير
- بطاقة كل مصدر في الفهرس تعرض عدد الصفوف التقريبي وآخر تحديث مع وسم «قديم» بعد العتبة القابلة للضبط وحالة جودة البيانات (سليم/تحذير/حرج) مع وقت القياس؛ ومصدر يتدهور إلى «حرج» يعلّق اعتماد التقارير المعتمدة عليه ويُشعر مالكيها.
- تقارير معتمدة على نمط LookML: طلب اعتماد ومراجعة وشارة «معتمد» ومدة اعتماد 180 يومًا مع تذكير بالمراجعة قبل 14 يومًا وسحب الاعتماد عند تغير التعريف أو تدهور المصدر وسجل اعتماد كامل.
- تتبّع النسب: لكل عمود السجل المصدر والعمود المصدر وأي تحويل بينهما كرسم (مصدر ← عمود ← تقرير) مع لقطة نسب محفوظة مع كل تشغيل وحجب فروع بلا منح.

## 2026-12-12: Report source index governance (migration 10321)

### Reports
- Every source card in the index shows the approximate row count, the last update with a "stale" tag past the configurable threshold, and the data-quality status (ok/warning/critical) with the measurement time; a source falling to critical suspends the certification of the reports that use it and notifies their owners.
- LookML-style certified reports: certification request and review, a "Certified" badge, a 180-day term with a review reminder 14 days before expiry, withdrawal when the definition changes or a source turns critical, and a full certification log.
- Lineage tracking: for every column the source register, the source column and any transform in between, as a graph (source → column → report), with a lineage snapshot stored with every run and branches without grants pruned.
