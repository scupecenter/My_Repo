## 2026-12-08 (L-1): Second-factor attempts per account: its own limit
**Security fix (Low).** The code check after the password counted attempts per account with the per-address number, so one account could be guessed at that many codes a minute from every address. It now has its own limit, `login.twofactor_attempts` (default 5 a minute, range 3 to 50), in Settings > Security > Limits. The per-address check is unchanged. Migration 9133 adds the row to the existing list (no table, no permission key).

## العربية
**إصلاح أمني (منخفض).** كان فحص رمز التحقق بعد كلمة المرور يحسب محاولات الحساب الواحد بحد العنوان، فيمكن تخمين رموز الحساب الواحد بهذا العدد في الدقيقة من كل عنوان. صار له الآن حد خاص به `login.twofactor_attempts` (الافتراضي 5 في الدقيقة، من 3 إلى 50) في الإعدادات > الأمان > الحدود. فحص العنوان كما هو. الهجرة 9133 تضيف الصف إلى القائمة الموجودة (بلا جدول وبلا مفتاح صلاحية).
