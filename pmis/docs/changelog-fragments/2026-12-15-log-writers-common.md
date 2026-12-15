EN: Move the shared request context, security-log writer and job-runs writer from logs/ to common/ so auth, db, jobs and documents use them from the lower common layer instead of importing logs, while the logs screens keep reading in one direction; one owner, one direction, no behaviour change.

AR:
نقل سياق الطلب المشترك وكاتب سجل الأمان وكاتب تشغيلات المهام من logs/ إلى common/ لكي تستخدمها المصادقة وقاعدة البيانات والمهام والمستندات من طبقة common الأدنى بدل استيراد logs، مع بقاء شاشات السجلات قارئة في اتجاه واحد؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
