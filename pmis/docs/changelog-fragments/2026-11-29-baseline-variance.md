## R2-2: baseline against actual per region and contractor (migration 0951, contract 0.15.1440)

### إضافة
- `GET /dashboard/baseline-variance?group=region|contractor` (read only, not audited): per group and milestone, units with a baseline, achieved, on time, open past the baseline, average variance in working days and the worst overdue. Names the approved baseline version and when it was approved (the plan frozen at approval).
- Dashboard card `ops_baseline_variance` (catalogue patched in place, migration 0951), listed in Settings > Dashboard.
- Reuses the baseline tables, the milestone tasks and the project calendar; no new table.

### مفتوح
- Stacked on R2-3 (#945): shares the grouping service and the controller.

### استكمال R2-2 (0.15.1440)
- اختيار نسخة خط أساس واحدة، وحفظ تواريخها وقت الاعتماد في snapshot حسب المنطقة؛ النسخ القديمة موسومة بتاريخ الالتقاط الفعلي.
- عرض المواقع المتأخرة من العدد مع صفحات وروابط المواقع، وحالات تحميل وخطأ وفراغ واضحة بالعربية والإنجليزية.
- البطاقة مغلقة افتراضيًا وتُفعّل صراحة من Settings > Dashboard. لا تتغير صلاحيات الجداول الحالية.
