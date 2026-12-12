## security: the push, document-text, import-resume and guest-state doors check a signed context

### أمان
- أبواب قاعدة البيانات الخاصة بإرسال إشعارات الدفع، واستخراج نص المستندات والتعرّف الضوئي، واستئناف استيراد الماستر، وحالة جلسة الضيف تتحقق الآن من سياق موقّع (اسم المهمة، أو الشخص نفسه أو مسؤول النظام لحالة الضيف) قبل التنفيذ. لا تغيير في منطق الدوال.

### Security
- The database doors of web push, document text and OCR, the Master-import resume and the guest session state now check a signed context (a job name, or the person themself or a System Admin for the guest state) before running. Function bodies are unchanged.
