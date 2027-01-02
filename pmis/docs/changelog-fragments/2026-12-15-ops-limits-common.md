EN: Move the shared operational-limits cache from ops/ to common/ so auth and the common idempotency service read limit() from the lower common layer instead of importing ops, while OpsLimitsService keeps refreshing it from the database; one owner, one direction, no behaviour change.

AR:
نقل ذاكرة الحدود التشغيلية المشتركة من ops/ إلى common/ لكي تقرأ المصادقة وخدمة عدم التكرار في common قيمة limit() من طبقة common الأدنى بدل استيراد ops، مع بقاء OpsLimitsService مسؤولة عن تحديثها من قاعدة البيانات؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
