## Link triggers test: isolated mock state

### تعديل
- اختبار LinkTriggers: الحالة الوهمية (rules والمقترحات) صارت تُصفَّر قبل كل اختبار (resetLinkTriggers بنمط resetRegisterColumns)، فاختبار «edits a draft rule» كان يفشل لأن اختباراً سابقاً في الملف نفسه ينشئ قاعدة على الرابط نفسه والخادم الوهمي يرفض المكرر. لا تغيير في السلوك أو الصلاحيات.
