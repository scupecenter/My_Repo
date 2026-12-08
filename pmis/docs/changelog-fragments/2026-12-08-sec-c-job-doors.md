## security: mail, log-purge and job-run doors check the signed job name

### أمان
- أبواب البريد وتنظيف السجلات وتشغيل المهام في قاعدة البيانات تتحقق الآن من اسم المهمة الموقّع (mail_send وlog_purge وjob_runs) قبل التنفيذ. لا تغيير في منطق الدوال.

### Security
- The mail claim, log purge and job-run database doors now check the signed job name (mail_send, log_purge, job_runs) before running. Function bodies are unchanged.
