## Calendar sync: data reset coverage (migration 9347)

## العربية

### البيانات
- جدول calendar_connections (ربط التقويم الشخصي، الرموز مشفّرة) يبقى كما هو عند إعادة ضبط البيانات ولا تقرأه الإعادة ولا تمسحه.
- جدول calendar_task_links يُحذف مع جزء المواقع لأنه يتبع مهمته (الترحيل 9347).
