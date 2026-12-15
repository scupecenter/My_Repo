EN: Move the shared job-hours cache from schedules/ to common/ so documents, jobs and logs read the nightly-job hours from the lower common layer instead of importing schedules, while schedules keeps refreshing it from the database; one owner, one direction, no behaviour change.

AR:
نقل ذاكرة ساعات المهام المشتركة من schedules/ إلى common/ لكي تقرأ المستندات والمهام والسجلات ساعات المهام الليلية من طبقة common الأدنى بدل استيراد schedules، مع بقاء schedules مسؤولة عن تحديثها من قاعدة البيانات؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
