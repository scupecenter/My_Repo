## علامات فارقة عامة للمشاريع (FT-12)

### إضافة
- علامة فارقة يحددها المستخدم على نموذج المهمة وعلى سجل السجل، لتمييز تاريخ مفتاحي، مع تجميع خارج سير عمل الموقع (الترحيل 4255، المرآة `db/sql/4255_milestone_flag.sql`، العقد 0.15.4255).
- `GET /milestones` يعرض المهام والسجلات المعلَّمة في مناطق المستخدم، الأقرب تاريخاً أولاً، لكل منها الموقع والحالة والرابط وصلاحية التعديل.
- تبديل العلامة عبر `PATCH /tasks/{task_id}/milestone` و`PATCH /registers/{register_key}/records/{record_id}/milestone`؛ يحتاج حق التحرير في منطقة الصف ويُقيَّد في التدقيق (`task_milestone_set` / `record_milestone_set`).
- العلامة حالة عرض خفيفة: لا ترفع إصدار If-Match ولا تغيّر أي تقدم أو بوابة أو قاعدة اعتماد، وليست معلم سير عمل محسوباً (MS1–MS10).

## Generic project milestones (FT-12)

### Added
- A user-defined milestone flag on a task instance and on a register record, marking a key date, with a rollup outside the site workflow (migration 4255, mirror `db/sql/4255_milestone_flag.sql`, contract 0.15.4255).
- `GET /milestones` lists the flagged tasks and records of the caller's regions, soonest first, each with its site, state, link and `can_edit`.
- The flag flips via `PATCH /tasks/{task_id}/milestone` and `PATCH /registers/{register_key}/records/{record_id}/milestone`; needs the edit right in the row's region and is audited (`task_milestone_set` / `record_milestone_set`).
- The flag is light display state: it does not bump the If-Match version and changes no progress, gate or approval rule; it is not a computed site-workflow milestone (MS1-MS10).
