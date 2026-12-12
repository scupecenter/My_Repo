## 2026-12-08: حد مستقل لمحاولات رمز التحقق الثنائي لكل حساب (two-factor tries get their own per-account limit)
**أمان**
- كان عدد محاولات رمز التحقق الثنائي لكل حساب يأخذ قيمة حد العنوان (login.ip_attempts)، فرفع حد العنوان لشبكة مكتب كبيرة كان يرفع حد الرموز معه بصمت، وخفضه كان يقفل المستخدمين من عاملهم الثاني. له الآن حده الخاص (الافتراضي 5)، وسيظهر في شاشة الحدود مع هجرة توحيد الحدود.
- EN: The per-account two-factor code tries used to take the per-address limit (login.ip_attempts), so raising the address limit for a big office network silently raised the code limit too, and lowering it could lock users out of their second factor. It now has its own limit (default 5); its row in Settings > Security > Limits comes with the limits consolidation migration.
