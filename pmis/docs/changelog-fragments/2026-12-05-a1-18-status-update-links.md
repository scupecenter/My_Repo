## A1-18: a weekly status update can name its site, task and issue (migration 5130, contract 0.15.5130)

### إضافة
- يمكن لتحديث الحالة الأسبوعي أن يذكر الموقع والمهمة والمشكلة التي يتعلق بها (الهجرة 5130، إضافية). تظهر الروابط المحلولة في الشاشة مع رابط إلى سجل المشكلة، ويُتحقق من كل معرّف: يجب أن يكون موجودًا ومرئيًا ضمن مناطق المواقع للمستخدم، وأن تتبع المهمة أو المشكلة الموقع المذكور معها. الروابط تُسجَّل في سجل التدقيق. القراءة كما هي، والكتابة للقادة فقط. نصوص EN/AR.

### Added
- A weekly status update may name the site, the task and the issue it is about (migration 5130, additive). `StatusUpdateInput` and `StatusUpdatePatch` gain optional `site_id`, `task_id`, `issue_id`; on a patch, sending any link field replaces the whole link set. `StatusUpdate` gains the resolved `site`, `task` and `issue` (each null when not linked). `x_status_post` and `x_status_edit` validate every given id (it must exist and be visible on the caller's Sites regions; a task or issue given with a site must belong to it). The links are recorded in the audit rows. Reads stay open to everyone who can read Sites; writes stay lead-only. EN/AR strings.
