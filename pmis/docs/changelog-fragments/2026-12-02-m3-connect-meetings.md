## تواصل: الاجتماعات (M3)

- اجتماعات داخل تبويب الاجتماعات في تواصل خلف مفتاح في الإعدادات (مطفأة افتراضيًا): عنوان وتفاصيل وموقع اختياري ووقت بداية ونهاية ومشاركون بدعوات يردون عليها بنعم أو لا أو ربما.
- رابط انضمام (زوم أو جوجل ميت أو تيمز أو غيرها، https فقط)، ومحضر يحرره المنظم أو كل مشارك حسب الإعداد، وقرارات يمكن ربطها بمهمة قائمة على نفس الموقع.
- تصل الدعوات بالتنبيهات ويظهر الاجتماع في التقويم الشخصي، والبريد اختياري من إعدادات التنبيهات. حالة التوفر (متاح، مشغول، بعيد، عدم الإزعاج) مع رسالة ومدة تظهر بجانب الاسم في المنتقيات.
- تبويب اجتماعات في صفحة الموقع يسرد اجتماعات ذلك الموقع القادمة والسابقة مع محاضرها، وكل بطاقة تفتح تفاصيل الاجتماع في تواصل (رابط مباشر /connect/meetings/<id>). تبقى القراءة ضمن اجتماعات الزائر نفسه.
- 2026-12-05 (fix, migrations 2120 and 2121 and their mirrors): the Connect meetings table is named connect_meetings. The name meetings is the legacy register table (0001), so the CREATE TABLE failed on every database. Functions, grants, db-security cases 63 and 64, and the API read use the new name. The mail-kind patch in 2120 used an E-string regex that raised "parentheses not balanced"; it is a plain string now.
