# Report2 relationships integrity (9111)

Contractor deactivate/reactivate (R2), hlc_pr_links checks (R3), GECOL contractor check (R4), reciprocal links (R5), link catalogue table (R6), cancel notify + orphans (R7), record site/task auto-link (R9), user work reassign (R10), site_weather FK (R11), lifecycle sync opt-in (opportunity 6).

سلامة العلاقات: المقاول، روابط HLC/GECOL، العلاقات المتبادلة، إشعار الإلغاء، الربط التلقائي، إعادة الإسناد، ومفتاح الطقس الخارجي.

API/UI/hooks: Settings > Registers > Relationships screen (EN/AR) for the relationship switches (GECOL enforcement and contractor/user/task lifecycle propagation default off), orphan/FK report + validate door, contractor deactivate/reactivate with notify and reassign of open work, user deactivation reassign (ball + pending approval votes, also via `successor_id` on user patch), reciprocal value-sync proposals on write (proposal only, target never written in place, joined to link proposals), and the open link-proposals count in menu-counts for the nav badge. All writes need a reason and are audited.

واجهة الإعدادات للعلاقات، دورة حياة المقاول مع الإشعار وإعادة الإسناد، إعادة إسناد عمل المستخدم، اقتراحات متبادلة، التحقق من المفاتيح الخارجية، وعدّاد اقتراحات الروابط.
