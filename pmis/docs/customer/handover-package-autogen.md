# Handover package, generated automatically (EN / AR)

**Setting up.** An admin opens Settings > Documents > Form templates, where the **Handover package** card is. The switch is off by default. Each rule names an approved form template (for example PAC), the moment it runs (a task is closed, or a warehouse movement of the site is posted) and the streams it covers (Tower Installation and Civil Works). A rule whose template is missing or not approved shows "waiting for an approved template" and does nothing. Turning the switch on or changing a rule asks for a reason and is audited.

**What happens.** About once an hour the system looks for sites where the task of a rule is closed (or a receipt, issue or return was posted, including materials issued from the warehouse or bought from the supplier) and no package exists yet. It numbers the document, fills the uploaded template with the site data and stores it in the site's Library archive. A document is never created twice, and a voided one is not rebuilt.

**Using it.** On the Library forms page the package of a site lists its documents with an "auto" mark. Print or download gives the filled HTML page (print it to PDF from the browser). An admin or the task holder can edit the generated copy with a reason; the edit is kept, marked "edited", and the system never overwrites it. To start over, void the document.

**Limits.** Only HTML templates are filled; a PDF layout must be converted to an HTML template first. "TI" means the Tower Installation stream.

---

# حزمة التسليم، تُنشأ تلقائياً

**الإعداد.** يفتح المدير الإعدادات > المستندات > قوالب النماذج حيث توجد بطاقة **حزمة التسليم**. المفتاح مطفأ افتراضياً. كل قاعدة تحدد قالباً معتمداً (مثل PAC) ولحظة التشغيل (إغلاق مهمة أو ترحيل حركة مخزن للموقع) والمسارات (تركيب الأبراج والأعمال المدنية). القاعدة التي قالبها مفقود أو غير معتمد تظهر «بانتظار قالب معتمد» ولا تفعل شيئاً. تشغيل المفتاح أو تغيير قاعدة يطلب سبباً ويُسجَّل في التدقيق.

**ما يحدث.** تقريباً كل ساعة يبحث النظام عن مواقع أُغلقت فيها مهمة القاعدة (أو رُحِّل استلام أو صرف أو إرجاع، بما في ذلك المواد المصروفة من المخزن أو المشتراة من المورد) ولا توجد لها حزمة. يرقّم النظام المستند ويملأ القالب المرفوع ببيانات الموقع ويحفظه في أرشيف المكتبة للموقع. لا يُنشأ المستند مرتين ولا يُعاد بناء المستند الملغى.

**الاستخدام.** في صفحة نماذج المكتبة تعرض حزمة الموقع مستنداتها بعلامة «تلقائي». الطباعة أو التنزيل يعطي صفحة HTML معبأة (تُطبع PDF من المتصفح). يستطيع المدير أو صاحب المهمة تعديل النسخة المولّدة بسبب، ويُحفظ التعديل بعلامة «معدّل» ولا يكتب النظام فوقه. للبدء من جديد يُلغى المستند.

**الحدود.** تُملأ قوالب HTML فقط؛ يجب تحويل تخطيط PDF إلى قالب HTML أولاً. «TI» تعني مسار تركيب الأبراج.
