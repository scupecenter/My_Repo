## 2026-12-08 (E3): مُنتقي موحّد ومفتاح تبديل موحّد في الواجهة
**تعديل.** كل قائمة منسدلة في الواجهة تمر الآن عبر مكوّن الاختيار المشترك (`Select`)، وكل خانة تشغيل/إيقاف عبر المفتاح المشترك (`Switch`)، في نحو 213 ملف واجهة. المظهر والسلوك موحّدان؛ لا تغيير في البيانات ولا في الصلاحيات ولا العقد ولا هجرة. أضيفت قاعدة eslint تمنع استعمال `select` الخام مستقبلًا.

## 2026-12-08 (E3): shared chooser and switch across the UI
**Changed.** Every dropdown in the web app now goes through the shared `Select` component, and every on/off toggle through the shared `Switch`, across about 213 UI files. Look and behaviour are the same everywhere; no change to data, permissions, the contract or migrations. An eslint rule now forbids a raw `select` from now on.
