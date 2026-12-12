## 2026-12-09 (أمان): بوابات داخل دوال الأهداف وصفحة السجل
**أمان**
- دوال goal_key_result_refresh و goal_tree تتطلبان الآن مستخدماً مسجّلاً، و goal_health و record_page_get تتطلبان مستخدماً مسجّلاً أو سياق مهمة موقّعاً. الأجسام والصلاحيات كما هي (الهجرة 9490، المرآة db/sql/9490_goals_record_page_doors.sql).
- لا تغيير في السلوك لمستخدمي الواجهة.

## 2026-12-09 (security): doors inside the goals and record page functions
**Security**
- goal_key_result_refresh and goal_tree now require a signed-in actor; goal_health and record_page_get require a signed-in actor or a signed job context. Bodies otherwise unchanged, grants unchanged (migration 9490, mirror db/sql/9490_goals_record_page_doors.sql).
- No behaviour change for app users.

**Rollout:** applies to the next migration run; no grant change, no new setting.
