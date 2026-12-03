# Record links, more (EN / AR)

## English walkthrough

1. **Link types**: a linked record shows what kind of link it is: blocked by, blocks, duplicates or relates to.
2. **Required links by state**: Settings > Record linking has a switch per link and per state (in review, in approval, approved). All are off by default; when one is on, the record cannot move to that state unless the link is filled.
3. **What happens when a link target is voided**: a policy per link, "When the target is voided": nothing, a notice in the void dialog, or refusing the void. The void dialog tells you how many records point to this record through declared links.
4. **One switch for link checks**: a single setting turns the link checks (enforcement and same-site) on every declared link on or off, with a reason and an audit record. It stays off until you turn it on.
5. **A direct link to anything**: one address for any record, /go/type/id, opens the screen that shows it (site, company, register record, task, snag, document, warehouse movement). The screen's permissions still apply.
6. **Show all linked records**: the linked records panel (site, company, task, snag, document, warehouse item) has a "Show all" button that opens every record of the group instead of the first five.
7. **Link in bulk**: the register bulk-actions bar has a "Link to record" button that sets a link field (defined in the record-links settings) to one record for every selected record. Each record is saved through the normal edit path; a record that refuses the link is rejected and named.
8. **Impact of a record**: the record dialog has an "Impact" section: "what this record affects" and "what it depends on", up to three steps across record links, with each record's site and a notice when the impact reaches other sites. Read-only, with the same permissions.
9. **Filters on links**: every register filter has new fields under "Linked records": "has link" per link field, and the count of records linked to this record (from every register or from a chosen one). "Has" means more than zero, "has none" means zero. The count respects read permissions, and the fields appear on their own when a link is added in the settings.
10. **Search by scope**: in the search box, a prefix narrows the scope: `snags: leak` searches one group, `in:procurement cable` searches one register. Up to 10 results show per group.
11. **Link health page**: Settings > Registers > Link health, for a System Admin, shows every register-to-register link with the count of records, the broken ones and the empty ones, with a summary, search, filtering and worst-first sorting. The shown list exports to CSV, and every broken or unlinked record has a link that opens it for fixing. The report moved here from the register columns.
12. **Final check**: a read-only script checks broken links, text fields that look like links, records without links, and that the on-save check matches the data. Settings > Registers > Final check, for a System Admin, shows the live counts.
13. **Bulk approve in register lists**: register lists can approve the selected records in bulk, preview how many of the selected records a bulk approve or void can actually run on, and select every record matching the filters across all pages. Three switches in Settings > Interface. Also, a short guidance text can show under any field of the record form, in English and Arabic, set per field in Settings > Interface, with a switch to turn it off.
14. **Approve the valid rows of an import batch**: on the import batch page, when some rows have errors and others are valid, an "Approve valid rows" button approves only the valid ones through the current decision path; the error rows stay outside the decision so you can fix them in the file.

## الشرح بالعربية

1. **أنواع الروابط**: السجل المرتبط يعرض نوع ارتباطه: محظور بواسطة، يحظر، يكرّر، أو يرتبط بـ.
2. **الربط المطلوب حسب الحالة**: الإعدادات > ربط السجلات فيها مفتاح لكل ربط ولكل حالة (قيد المراجعة، قيد الاعتماد، معتمد). كلها مطفأة افتراضيًا؛ وعند تشغيل أحدها لا ينتقل السجل إلى تلك الحالة إلا والربط معبّأ.
3. **ماذا يحدث عند إلغاء هدف الرابط**: سياسة لكل ربط، «عند إلغاء الهدف»: لا شيء، أو تنبيه في نافذة الإلغاء، أو رفض الإلغاء. نافذة الإلغاء تخبرك كم سجلًا يشير إلى هذا السجل عبر روابط معلنة.
4. **مفتاح واحد لفحص الروابط**: إعداد واحد يفعّل فحص الروابط (الفرض ونفس الموقع) على كل الروابط المعلنة أو يوقفها، بسبب وسجل تدقيق. يبقى متوقفًا حتى تفعّله.
5. **رابط مباشر موحّد**: عنوان واحد لأي سجل بالشكل ‎/go/النوع/المعرّف يفتح الشاشة التي تعرضه (موقع، شركة، سجل، مهمة، ملاحظة، وثيقة، حركة مستودع). تبقى صلاحيات الشاشة كما هي.
6. **عرض كل المرتبط**: لوحة السجلات المرتبطة (موقع، شركة، مهمة، ملاحظة، مستند، صنف مخزن) فيها زر «عرض الكل» يفتح كل سجلات المجموعة بدل أول خمسة.
7. **الربط الجماعي**: شريط الإجراءات الجماعية للسجل فيه زر «ربط بسجل» يضبط حقل ربط (معرّفًا في إعدادات روابط السجلات) على سجل واحد لكل السجلات المحددة. كل سجل يُحفظ بمسار التعديل العادي، والسجل الذي لا يقبل الربط يُرفض ويُذكر.
8. **أثر السجل**: نافذة السجل فيها قسم «الأثر»: «ما يتأثر بهذا السجل» و«ما يعتمد عليه» حتى ثلاث خطوات عبر روابط السجلات، مع موقع كل سجل وتنبيه عندما يصل الأثر إلى مواقع أخرى. للقراءة فقط وبالصلاحيات نفسها.
9. **مرشحات الروابط**: في مرشح كل سجل حقول جديدة ضمن «السجلات المرتبطة»: «له ربط» لكل حقل ربط، وعدد السجلات المرتبطة بهذا السجل (من كل السجلات أو من سجل معين). «له» يعني أكثر من صفر و«ليس له» يعني صفر. العد يحترم صلاحيات القراءة، والحقول تظهر تلقائيًا مع أي ربط يُضاف في الإعدادات.
10. **البحث بالنطاق**: في مربع البحث تحدد النطاق ببادئة: ‏`snags: تسرب` للبحث في مجموعة واحدة، أو ‏`in:procurement كابل` للبحث في سجل واحد. يظهر حتى 10 نتائج لكل مجموعة.
11. **صفحة صحة الروابط**: الإعدادات > السجلات > صحة الروابط (لمدير النظام) تعرض كل ربط بين السجلات مع عدد السجلات والمكسور منها والفارغ، مع ملخص وبحث وتصفية وترتيب يبدأ بالأسوأ. تُصدَّر القائمة المعروضة إلى CSV، ولكل سجل مكسور أو بلا ربط رابط يفتحه لإصلاحه. انتقل التقرير إلى هنا من أعمدة السجلات.
12. **الفحص النهائي**: سكربت للقراءة فقط يفحص الروابط المكسورة والحقول النصية التي تشبه الروابط والسجلات بلا ربط وتوافق فحص الحفظ مع البيانات. الإعدادات > السجلات > الفحص النهائي (لمدير النظام) تعرض الأعداد الحية.
13. **الاعتماد الجماعي في قوائم السجلات**: قوائم السجلات يمكنها اعتماد السجلات المحددة جماعيًا، ومعاينة عدد السجلات التي يمكن تنفيذ الاعتماد أو الإبطال الجماعي عليها قبل تنفيذه، وتحديد كل السجلات المطابقة للمرشحات في كل الصفحات. ثلاثة مفاتيح في الإعدادات > الواجهة. كذلك يمكن أن يظهر نص إرشادي قصير تحت أي حقل في نموذج السجل، بالإنجليزية والعربية، يُضبط لكل حقل من الإعدادات > الواجهة، مع مفتاح لإيقافه.
14. **اعتماد الصفوف الصالحة من دفعة استيراد**: في صفحة دفعة الاستيراد، عند وجود صفوف فيها أخطاء وأخرى صالحة، زر «اعتماد الصفوف الصالحة» يعتمد الصالحة فقط بمسار القرار الحالي، وتبقى الصفوف الخاطئة خارج القرار لتصحيحها في الملف.
