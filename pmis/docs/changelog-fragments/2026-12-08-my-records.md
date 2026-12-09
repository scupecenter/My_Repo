## 2026-12-08 (FT-26): سجلاتي، الطابور الشخصي عبر السجلات (الهجرة 9406، العقد 0.15.4270)
**إضافة**
- `GET /me/records` وصفحة `/my-records`: ثلاث سلال لا تتداخل، المسندة إليّ (حقل مستخدم يحمل اسمي أو سجل مثبّت لي)، وبانتظار قرار بعد أن قدّمته أنا، وما أنشأته أنا. حالات مفتوحة فقط، وأحدث نسخة، وضمن مناطقي وحيث أملك صلاحية العرض على وحدة السجل.
- مدخل «سجلاتي» في القائمة الجانبية تحت My Work: مفتاح `my_records` في `nav_item_catalogue` (الهجرة 9406) ويظهر لكل مستخدم فعّال (للقائمة فقط؛ الطابور يقرأ بصلاحيات المستخدم نفسه).
**تعديل**
- إصلاح: شرط السلال كان يعطي NULL لسجل بلا تثبيت فتسقط السلتان «بانتظار» و«أنشأته» صفوفًا؛ صارت الشروط لا تعطي NULL.
- إزالة نسخة زائدة من `navItems.ts` خارج `components/`.
**الأثر:** لا تغيير في أي صلاحية.

## 2026-12-08 (FT-26): My records, the personal queue across the registers (migration 9406, contract 0.15.4270)
**Added**
- `GET /me/records` and the page `/my-records`: three buckets that never overlap: assigned to me (a user field holds me, or the record is pinned to me), awaiting a decision after I submitted it, and created by me. Open states only, latest version only, within my regions and where I hold `view` on the register's module.
- A "My records" side-menu entry under My Work: key `my_records` in `nav_item_catalogue` (migration 9406), shown to every active user (menu only; the queue reads with the caller's own rights).
**Changed**
- Fix: the bucket predicates were NULL for an unpinned record, so the awaiting and created buckets dropped rows (`NOT NULL` is NULL); the predicates are never NULL now.
- Removed a stray duplicate `navItems.ts` outside `components/`.
**Impact:** no permission changes.
