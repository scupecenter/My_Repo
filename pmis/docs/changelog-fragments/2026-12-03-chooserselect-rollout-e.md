## 2026-12-03 (الواجهة): تعميم ChooserSelect، الدفعة الأخيرة (E)

**إضافة**
- القوائم المعتمدة على البيانات في شاشات لوحة المتابعة والأشخاص والمكتبة أصبحت ChooserSelect: مرشحات اللوحة (المرحلة والمسار والعرض والمواقع السريعة)، وAccessGuide وInviteDialog وUsers وRoles وProfiles وOrg وTemplates وCompaniesOnboarding وWorkload وAssignments وDailyPlan وMessages وMyLabels وEntityLocks وDocSlots وRecordTemplateBar وPhotoField وMedia وLogFilters وMatrix وDelegation وField.
- القوائم القصيرة الثابتة تبقى Select عادية، وحُوّلت 16 مجموعة اختبار إلى تفاعل المنتقي.
- في DailyPlan حُوّلت ثلاث قوائم <select> خام قديمة في الشاشة نفسها، فأُزيلت أخطاء lint القائمة على ذلك الملف (مع إبقاء خيارات الرجوع).
