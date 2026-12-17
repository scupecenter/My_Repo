## fix: record_links_sync is split into a job-gated door and a worker

### تعديل
- DB only (migration 9472). `record_links_sync(text, uuid)` is now a door that only the signed job context `record_links_sync` may call; the body moved to `record_links_sync_worker`, which the two record triggers call. No change for a record save. No grant to `pmis_app`.
- قاعدة البيانات فقط (الترحيل 9472): الدالة `record_links_sync` صارت بابًا لا يفتحه إلا سياق المهمة الموقّع `record_links_sync`، ونُقل المحتوى إلى `record_links_sync_worker` الذي تستدعيه محفزات السجلات. لا تغيير عند حفظ سجل ولا منح جديد.
