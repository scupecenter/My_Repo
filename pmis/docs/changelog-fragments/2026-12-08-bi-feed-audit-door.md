## 2026-12-08 (أمان): بوابة داخل دالة تدقيق قراءة تغذية BI
**أمان**
- دالة bi_feed_audit_read ترفض الآن أي جلسة بلا مستخدم مسجّل. الجسم والصلاحيات كما هي (الهجرة 9462، المرآة db/sql/202701021715_bi_feed_audit_door.sql).
- لا تغيير في السلوك: كل قراءة للتغذية تمر أولاً عبر bi_feed_gate الذي يشترط مستخدماً مسجّلاً.

## 2026-12-08 (security): door inside the BI feed read audit function
**Security**
- bi_feed_audit_read now refuses any session without a signed-in actor. Body and grants are unchanged (migration 9462, mirror db/sql/202701021715_bi_feed_audit_door.sql).
- No behaviour change: every feed read already passes bi_feed_gate first, which requires a signed-in actor.

**Rollout:** applies to the next migration run; no grant change, no new setting.
