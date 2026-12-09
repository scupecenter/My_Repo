# الشريط الجانبي الشخصي (البند 4) — 0242 / 0.15.231

Status (checked against main 2026-12-09): 8 of 8 points executed, 0 open.

Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

موافقة المالك 2026-11-27 على مقترح التحسينات: «يختار المستخدم ما يظهر في شريطه وترتيبه وأسلوب شاراته، ويُحفظ في ملف تعريفه» (مع تثبيت الاختصارات).

## القرارات

- **التخزين**: المفتاح `sidebar` داخل `users.ui_prefs` (من 0196) — بنية: `hidden` (شاشات مخفية)، `order` (ترتيب داخل العنوان)، `badge_style` (`full`/`dot`/`none`)، `pins` (حتى 20 اختصارًا). لا عمود جديد ولا باب جديد: نفس باب `idm_update_own_profile` ونفس التدقيق `profile_updated` (لكل مفتاح).
- **الاستقلال عن أبعاد المظهر**: نص `ui_prefs` بلا `sidebar` يُبقي المخزَّن؛ نص فيه `sidebar` فقط يُبقي الأبعاد؛ قفل التصميم (`allow_user_choice = false`) لا يمنع الشريط (ليس بُعد مظهر) — القفل يحكم أبعاد النص المُرسل لا المخزَّن.
- **الترتيب**: ترتيب المؤسسة (`ui.nav_layout`) يقرر العناوين وموضع كل شاشة؛ `order` يرتّب الشاشات داخل عنوانها فقط (المذكورة أولًا ثم الباقي بترتيب المؤسسة)، والعناوين الفرعية ثابتة في مكانها. قائمة الصلاحيات تُرشّح أولًا دائمًا — التراكب لا يضيف شاشة.
- **التحقق**: `ui_nav_check` في قاعدة البيانات (مفتاح مجهول/قيمة خارج المسموح/أكثر من 20 اختصارًا = رفض)، ونفس الشيء في zod بالخدمة. مفاتيح القوائم تعرفها الواجهة وتتجاهل المجهول عند الرسم.
- **الواجهة**: قسم «الشريط الجانبي» في «ملفي» بمعاينة حية (المسودة تُكتب في /me المخزّن فيرسمها الشريط فورًا) وتطبيق/تراجع مثل قسم المظهر. الاختصارات تُدار من نجمة القائمة نفسها وتُحفظ في الملف؛ مفضلات المتصفح القديمة (`pmis.nav.favs`) تنتقل إلى الملف مرة واحدة.
- الشارات: `full` الرقم (الافتراضي الحالي)، `dot` نقطة دائمًا، `none` بلا شارة.

## الاختبار

- وحدة الواجهة: `lib/sidebarPrefs.test.ts` (الترشيح والترتيب والتراكب)؛ مكوّن: `sidebar.test.tsx` (إخفاء/ترتيب/تثبيت/شارة نقطة/انتقال المفضلات).
- الخادم: `ui-identity.test.ts` (حفظ وتدقيق واستقلال عن الأبعاد، الرفضات، القفل)؛ والباب تحقق محليًا على قاعدة بيانات حقيقية قبل الرفع.

## Addendum: menu mode (migration 0527)

`ui_prefs.sidebar.mode` is `pinned` (default, not stored) or `autohide`. Order of precedence in the Shell: the click on the pin button in this session, the profile mode, the pin kept in this browser, the menu style of the appearance profile. The pin button now also saves the mode in the profile. Auto-hide opens on hover, focus, Ctrl+B (not while typing in a field) and touch; Escape or a touch elsewhere closes it. Profile > Sidebar has the selector.

## Done (verified 2026-12-09)

- Storage: ui_prefs.sidebar (hidden, order, badge_style, pins up to 20): db/sql/241_sidebar_prefs.sql; migration 0242
- Independence from appearance dimensions; design lock does not stop sidebar: db/sql/241; api/test/ui-identity.test.ts
- Order: organisation order decides headings, user order inside a heading: web lib/sidebarPrefs.ts
- Validation ui_nav_check and matching schema in the service: db/sql/241_sidebar_prefs.sql
- UI: Sidebar section in My profile with live preview, pins from the menu star, favourites moved once: web components/Sidebar.tsx, sidebar.test.tsx
- Badge styles full, dot, none: web lib/sidebarPrefs.ts
- Tests: sidebarPrefs.test.ts, sidebar.test.tsx, ui-identity.test.ts: files exist
- Addendum: menu mode pinned or autohide (migration 0527): migration 0527_sidebar_mode; web lib/sidebarPrefs.ts autohide
