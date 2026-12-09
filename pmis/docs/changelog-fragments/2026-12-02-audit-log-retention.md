- سجل التدقيق له احتفاظ قابل للضبط ‏(الإعداد logs.retention.audit_log_days، افتراضي وأدنى 365 يومًا‏) مثل سجلَّي النظام والأمان وبقواعدهما نفسها ‏(سبب وتحقق إضافي عند التقليل وتنبيه إلزامي‏). مهمة الحذف الليلية تؤرشف البادئة المنتهية في جدول audit_log_archive ضمن المعاملة نفسها قبل حذفها ‏(تصدير قبل الحذف‏)، مع بقاء سلسلة التجزئة قابلة للتحقق بعد نقطة الحذف، والأرشيف إلحاقي فقط يكتبه الحذف وحده ويقرؤه مدير النظام عبر قارئ مدقَّق ‏(GET /audit-log/archive)‏.

**أمان**
- دالة قراءة إعدادات الاحتفاظ ترفض أي جلسة بلا مستخدم مسجّل أو سياق مهمة موقّع، ودالة تنظيف سجل التدقيق تعمل فقط داخل مهمة log_purge الموقّعة.

**Security**
- The retention settings reader refuses any session without a signed-in actor or a signed job context, and the audit log purge runs only inside the signed log_purge job.
