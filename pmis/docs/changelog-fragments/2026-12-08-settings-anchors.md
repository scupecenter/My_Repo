## 2026-12-08: روابط الإعدادات ذات المرساة (#) تنتقل إلى العنصر المطلوب
**تعديل**
- صفحة الإعدادات تتبع الآن المرساة في الرابط (`#اسم`) وتنزلق إلى العنصر الذي يحملها. إذا ظهر العنصر بعد تحميل بياناته، تعيد الصفحة المحاولة حتى يظهر (حتى 60 إطارًا) ثم تتوقف. تحترم الحركة المخفّضة (تنتقل مباشرة بلا انزلاق).
- بطاقات فهرس الإعدادات صارت تحمل معرّفًا (`settings-index-…`) فيمكن الرابط إليها مباشرة.
- واجهة فقط: بلا هجرة وبلا عقد وبلا صلاحيات.

## 2026-12-08: Settings links with an anchor (#) scroll to the target
**Changed**
- The Settings page now follows the anchor in the URL (`#name`) and scrolls to the element that carries it. When the element renders after its data loads, the page retries until it appears (up to 60 frames) and then stops. Reduced motion is respected (it jumps with no smooth scroll).
- The Settings index cards now carry an id (`settings-index-…`) so a link can point at one directly.
- Interface only: no migration, no contract change, no permission change.
