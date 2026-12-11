## 2026-12-12: تضمينات موقَّعة بحد مشاهدات وكلمة مرور (الترحيل 10324)

### التقارير
- حد مشاهدات لكل تضمين موقَّع (افتراضيًا بلا حد، حتى 1000 مشاهدة): عند بلوغ الحد يتوقف الرابط ويُلغى تلقائيًا، ويُبلَّغ المنشئ عند 80% وعند البلوغ.
- كلمة مرور اختيارية للتضمين: تُحفظ مجزَّأة بالملح ولا تُحفظ كنص، وتُطلب قبل عرض اللقطة، وتُقفل بعد 5 محاولات فاشلة، ويمكن تدويرها فتُلغى القديمة فورًا.

## 2026-12-12: Signed embeds with a view limit and a password (migration 10324)

### Reports
- A view limit per signed embed (no limit by default, up to 1000 views): at the limit the link stops working and revokes itself, and the creator is notified at 80% and when it is reached.
- An optional password on an embed: stored salted and hashed, never as plaintext, asked before the snapshot is shown, locking after 5 failed attempts, and rotatable so the old one stops working immediately.
