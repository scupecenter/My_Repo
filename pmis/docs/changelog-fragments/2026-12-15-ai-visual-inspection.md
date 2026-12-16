# AI visual inspection (ISDP-09, migration 12233 + 9970 late binding, contract 0.15.12233)

- New AI feature `visual_inspection` (default off): the vision model drafts findings over quality
  photos with evidence, confidence, a checklist diff and sources; a human approves or rejects the
  draft. No automatic acceptance, sending or deletion.
- `ai.visual` settings (scope, model, limits, confidence, retention, cost cap, external lock,
  emergency stop, auto-request on upload, maker-checker, escalation), review queue and live stats
  in the AI screen, central notifications, daily expiry/escalation/retention job.
- Door table `ai_visual_inspections` (forced RLS, no app grant), data-reset wipe, EN/AR strings,
  OpenAPI paths and mocks.

# الفحص البصري بالذكاء الاصطناعي (ISDP-09)

- ميزة جديدة مطفأة افتراضيًا: يصوغ نموذج الرؤية ملاحظات على صور الجودة مع الدليل والثقة وفرق
  قائمة الفحص والمصادر؛ والإنسان يعتمد المسودة أو يرفضها. لا قبول ولا إرسال ولا حذف تلقائي.
- إعدادات كاملة وقائمة مراجعة وإحصاء حي وإشعارات مركزية ومهمة يومية للانتهاء والتصعيد والاحتفاظ.
