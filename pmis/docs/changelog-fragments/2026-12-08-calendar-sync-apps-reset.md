## Calendar sync: data reset coverage for the provider client table (migration 9471)

### البيانات
- جدول calendar_sync_apps (معرّف عميل OAuth والسر المشفّر لكل مزوّد تقويم) يبقى كما هو عند إعادة ضبط البيانات، ولا تقرأه الإعادة ولا تمسحه (الترحيل 9471).

### Data
- The calendar_sync_apps table (the OAuth client id and encrypted secret of each calendar provider) is kept by a data reset; the reset neither reads nor wipes it (migration 9471).
