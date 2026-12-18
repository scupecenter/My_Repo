# الشريط الجانبي الشخصي (البند 4) — 0242 / 0.15.231

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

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
- الخادم: `ui-identity.test.ts` (حفظ وتدقيق واستقلال عن الأبعاد، الرفضات، القفل)؛ والباب تحقق محليًا على PostgreSQL حقيقي قبل الرفع.

## Addendum: menu mode (migration 0527)

`ui_prefs.sidebar.mode` is `pinned` (default, not stored) or `autohide`. Order of precedence in the Shell: the click on the pin button in this session, the profile mode, the pin kept in this browser, the menu style of the appearance profile. The pin button now also saves the mode in the profile. Auto-hide opens on hover, focus, Ctrl+B (not while typing in a field) and touch; Escape or a touch elsewhere closes it. Profile > Sidebar has the selector.
