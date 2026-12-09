## FR-7 المرحلتان 2 و3: من يستطيع التصرف عند مستوى واحد

### إضافة
- دالة قراءة واحدة `level_engine_resolve` (الترحيل 9520) تجيب، لأي مهمة أو سجل أو ملاحظة جودة ولأي مستوى (L1 أو L2)، عن القاعدة التي تحسم ومن يستطيع التصرف. تستدعي فقط ما تستدعيه المسارات الثلاثة اليوم ولا تغيّر شيئًا مما يقرر من يعتمد.
- نقطة `GET /matrix/levels/resolve` لمدير النظام أو مفوّض مصفوفة المسؤوليات، وزر «من يستطيع التصرف هنا» (للقراءة فقط) في درج المهمة ودرج السجل وبطاقة الملاحظة.
- اختبار يقارن الإجابة بإجابة كل مسار على حدة لعيّنة من كل المهام والسجلات والملاحظات.

### مفتوح
- المراحل 4 إلى 6 (استدعاء المسارات لهذه الدالة، تعديل القاعدة من الشاشة، الاستلام والتفويض والتغطية) تغيّر من يعتمد وتنتظر قرار المالك.

## FR-7 phases 2 and 3: who may act at one level

### Added
- One read function, `level_engine_resolve` (migration 9520), answers for any workflow task, register record or snag and for a level (L1 or L2) which rule decides and who may act. It only calls what the three paths already call and changes nothing that decides who may approve.
- `GET /matrix/levels/resolve` for a System Admin or a delegate of the Responsibility Matrix, and a read-only "Who can act on this" button on the task drawer, the register record drawer and the snag card.
- A test compares the answer with each path's own answer for a sample of every task, record and snag.

### Open
- Phases 4 to 6 (the paths calling this function, editing the rule from the screen, claim, delegate and cover) change who may approve and wait for the owner's decision.
