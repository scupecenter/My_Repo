## Registers as workflow steps: Car Dispatcher and Financial Advances join the editor (migration 9551)

### إضافة
- في «استوديو سير العمل» تُوضع السجلات (موزع السيارات، السلف المالية، أو أي سجل نشط) في نسخة سير العمل كخطوة لها موضع وتبعيات على المهام والعلامات. الموضع فقط بلا محرك جديد: الخطوة لا حالة لها ولا تعلّق شيئاً، وسجلات السجل تحتفظ باعتمادات المصفوفة الخاصة بها، وتظهر على الخطوة حالة مشتقة للقراءة فقط (أعداد السجلات بحالتها وآخر اعتماد).
- النسخ المسودة تأخذ الخطوات وروابطها معها عند إنشائها.
- مسارات جديدة: `GET /workflow/versions/{version}/register-steps` و`POST .../register-steps/preview` و`POST .../register-steps` و`POST .../register-steps/remove` (سبب وIf-Match وتحقق إضافي؛ لا تغيير في الصلاحيات، يكفي حق `task_definitions`).

### Addition
- In the Workflow Studio a register (Car Dispatcher, Financial Advances, or any active register) is placed in a workflow version as a step with a position and dependencies on tasks and milestones. Placement only, no new engine: the step keeps no state and gates nothing; the register's records keep their own matrix approvals, and the step shows a read-only derived status (record counts by state, last approval).
- A new draft copies the steps and their links.
- New paths: `GET /workflow/versions/{version}/register-steps`, `POST .../register-steps/preview`, `POST .../register-steps` and `POST .../register-steps/remove` (reason, If-Match and step-up; no permission change, the editor's `task_definitions` right covers the steps).
