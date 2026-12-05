# Dashboard additions builder: add a card or build a custom metric (EN / AR)

## English walkthrough

Who: a System Admin with the Settings > Dashboard right. Everyone else only sees the result as a card on the dashboard.

1. Open Settings > Dashboard and choose the tab (each dashboard tab has its own list).
2. Use the Add widget list. It offers every card of the dashboard catalogue that this tab hides, plus Custom metric... There is only one catalogue: no second list of cards exists.
3. To bring back a card, choose it. It is added to the tab layout. Order and hide it as any other card.
4. To build a new metric, choose Custom metric... and fill the dialog:
   - Name in English (required) and in Arabic, up to 80 characters each.
   - Register: the register whose records are counted.
   - Filter (optional): the same AND/OR filter builder and fields as saved views. Fields hidden from you are not offered.
   - Measure: Count (records that match), Share of all records (matching records as a percentage of all the records of the register in the viewer's scope), or Average days between two dates (choose a From date and a To date from the register's date fields; the two must differ; only records that have both dates are used).
   - Chart: Number only, Bars by state or Donut by state.
5. Write the reason and save. The change is recorded in the settings history. Save stays disabled until the name, the register and, for average days, both dates are set.
6. The new card appears on every tab until it is hidden there, and can be shown, hidden and ordered in Settings > Dashboard like any card. It also works in each user's own layout (Customize my dashboard).
7. To remove one, use Remove in the Custom metric widgets list, with a reason. This removes the card from every tab. The register records are not touched.

## What the card shows
The number, "N of M records" (matching and total), and bars or a donut by state when chosen. Percentages and averages are rounded to one decimal. With no data the card shows a dash, never zero.

## Who sees what
No permission is widened. A viewer needs the dashboard right, the right to view the register, and the region scope of the register. Without them the card says "You have no access to this register." If the register is switched off it says "This register is switched off." If a date field of the widget is hidden from the viewer it says "A date field of this widget is not available to you." Filtering stays as in the register list: the latest version of each record only.

## Limits
- At most 30 custom metric widgets.
- Names 1 to 80 characters.
- A filter field the register no longer has is refused on save.
- Registers only: no other data sources and no joins across registers.

## Settings
Settings > Dashboard: the Add widget list on each tab and the Custom metric widgets panel (list, add, remove). Saved with a reason and recorded in the settings history.

## الشرح بالعربية

من يستخدمها: مدير النظام الذي لديه صلاحية الإعدادات > لوحة المتابعة. بقية المستخدمين يرون النتيجة فقط بطاقةً في لوحة المتابعة.

1. افتح الإعدادات > لوحة المتابعة واختر التبويب (لكل تبويب قائمته).
2. استخدم قائمة «إضافة أداة». تعرض كل بطاقات كتالوج لوحة المتابعة التي يخفيها هذا التبويب، إضافة إلى «مؤشر مخصص...». الكتالوج واحد ولا توجد قائمة ثانية للبطاقات.
3. لإرجاع بطاقة اختَرها فتُضاف إلى تخطيط التبويب. رتّبها أو أخفِها كأي بطاقة أخرى.
4. لبناء مؤشر جديد اختر «مؤشر مخصص...» واملأ النافذة:
   - الاسم بالإنجليزية (مطلوب) وبالعربية، حتى 80 حرفًا لكل منهما.
   - السجل: السجل الذي تُحسب سجلاته.
   - المرشح (اختياري): نفس منشئ المرشحات (و/أو) ونفس الحقول المستخدمة في العروض المحفوظة. الحقول المخفية عنك لا تُعرض.
   - المقياس: العدد (السجلات المطابقة)، أو النسبة من كل السجلات (السجلات المطابقة كنسبة مئوية من كل سجلات السجل ضمن نطاق من يعرض البطاقة)، أو متوسط الأيام بين تاريخين (اختر «من تاريخ» و«إلى تاريخ» من حقول التاريخ في السجل، ويجب أن يختلفا، وتُستخدم السجلات التي لها التاريخان فقط).
   - الرسم: رقم فقط، أو أعمدة حسب الحالة، أو دائري حسب الحالة.
5. اكتب السبب ثم احفظ. يُسجَّل التغيير في سجل الإعدادات. يبقى زر الحفظ معطلًا حتى يُحدَّد الاسم والسجل، وفي متوسط الأيام التاريخان معًا.
6. تظهر البطاقة الجديدة في كل التبويبات حتى تُخفى فيها، ويمكن إظهارها وإخفاؤها وترتيبها في الإعدادات > لوحة المتابعة كأي بطاقة، وتعمل أيضًا في تخطيط كل مستخدم (تخصيص لوحتي).
7. للإزالة استخدم «إزالة» في قائمة أدوات المؤشرات المخصصة مع ذكر السبب. تزول البطاقة من كل التبويبات ولا تتأثر سجلات السجل.

## ما تعرضه البطاقة
الرقم، و«N من M سجلاً» (المطابقة والإجمالي)، وأعمدة أو رسمًا دائريًا حسب الحالة عند اختياره. تُقرَّب النسب والمتوسطات إلى منزلة عشرية واحدة. عند غياب البيانات تعرض البطاقة شرطة وليس صفرًا.

## من يرى ماذا
لا تتسع أي صلاحية. يحتاج من يعرض البطاقة إلى صلاحية لوحة المتابعة وصلاحية عرض السجل ونطاق منطقة السجل. وبدونها تقول البطاقة «ليس لديك صلاحية على هذا السجل.» وإن كان السجل متوقفًا تقول «هذا السجل متوقف.» وإن كان حقل تاريخ في الأداة مخفيًا عنه تقول «حقل تاريخ في هذه الأداة غير متاح لك.» ويبقى الترشيح كما في قائمة السجل: آخر نسخة من كل سجل فقط.

## الحدود
- 30 أداة مؤشر مخصص كحد أقصى.
- الاسم من 1 إلى 80 حرفًا.
- يُرفض عند الحفظ حقل مرشح لم يعد موجودًا في السجل.
- السجلات فقط: لا مصادر بيانات أخرى ولا ربط بين السجلات.

## الإعدادات
الإعدادات > لوحة المتابعة: قائمة «إضافة أداة» في كل تبويب ولوحة أدوات المؤشرات المخصصة (عرض وإضافة وإزالة). تُحفظ مع سبب وتُسجَّل في سجل الإعدادات.
