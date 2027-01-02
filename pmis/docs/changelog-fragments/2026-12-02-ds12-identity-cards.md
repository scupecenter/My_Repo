# DS-12: إغلاق التوحيد — بطاقات الهوية ورفع الشعار

## قرارات
- مكون `OptionCard` (في `OptionRow.tsx`) للخيار الغني بمعاينة: نفس دلالة OptionGroup، مع ring وdata-selected مقروءين من حالة checked للحقل، وفتحات للمعاينة والشارة والوصف.
- رفع الشعار في Identity صار نمطًا سليمًا: `Field` بتسمية «ملف الشعار» تحكمها زر بمظهر btn (زر labelable)، وحقل الملف الخفي محفوظ وموسوم بـ aria-label؛ لم يعد label.btn يلف حقلًا خفيًا.
- مفاتيح i18n جديدة identity.logo_file بالإنجليزية والعربية.

## إضافة
- `OptionCard` مع اختبارين (ring/data-selected مع الحالة، والتعطيل).

## تعديل
- منتقي الهوية البصرية: fieldset+legend خام إلى OptionGroup، وبطاقات label الخام إلى OptionCard؛ أزلنا role=radiogroup المكرر لأن fieldset+legend يكفيان.

## أمان
- لا تغيير على أي إعداد أمني؛ Identity هنا محرر إعدادات المظهر.

## مفتوح
- لا شيء في نطاق DS-12 للإعدادات.
