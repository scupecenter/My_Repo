## 2026-12-08 (R2-10): صفحة «يومي»، مدخلها في القائمة الجانبية ومفاتيح الأقسام (الهجرة 9380، العقد 0.15.9380)
**إضافة**
- صفحة `/my-work/my-day`: عدّادات الشريط، ومتأخراتي، والمستحق اليوم، وما ينتظر اعتمادي، والإشارات غير المقروءة، والمتابعات التي تغيّرت، ومواقع الخطة اليومية لليوم في مناطقي. كل مربع يفتح شاشته الكاملة. تقرأ بصلاحيات المستخدم ونطاق مناطقه ولا تغيّر شيئًا.
- مفتاح `my_day` في كتالوج القائمة الجانبية (`nav_item_catalogue`) ومدخل «يومي» تحت My Work (للقائمة فقط؛ يُخفى مع Inbox عند إخفائه للدور). رابط «فتح صفحة يومي» تحت الشريط.
- القسم `my_day.blocks` في `ui.features`: مفتاح لكل قسم (late، due_today، awaiting، mentions، followups، plan)، والمفقود يعني مفعّل. الإعدادات > الشاشات > الواجهة > يومي. العقد: إضافة اختيارية فقط.
**الأثر:** لا تغيير في أي صلاحية. هذا الطلب يحمل المحتوى الأصلي لفرع `feat/r2-10b-my-day-nav-settings` (الطلب #954 المغلق) مرقّمًا من جديد على 9380.

## 2026-12-08 (R2-10): the My day page, its menu entry and per-block switches (migration 9380, contract 0.15.9380)
**Added**
- Page `/my-work/my-day`: the strip counters, my late items, due today, awaiting my approval, unread mentions, followed items that changed, and today's Daily Plan sites in my regions. Each block opens its full screen. It reads with the caller's own rights and region scope and changes nothing.
- Key `my_day` in the side-menu catalogue (`nav_item_catalogue`) and a "My day" entry under My Work (menu only; hidden together with Inbox when Inbox is hidden for a role). A link "Open the My day page" under the strip.
- Section `my_day.blocks` in `ui.features`: one switch per block (late, due_today, awaiting, mentions, followups, plan); a missing block is on. Settings > Screens > Interface > My day. Contract: optional additive only.
**Impact:** no permission changes. This PR carries the original content of branch `feat/r2-10b-my-day-nav-settings` (closed PR #954), renumbered to 9380.
