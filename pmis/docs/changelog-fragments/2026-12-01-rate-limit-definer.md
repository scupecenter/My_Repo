## 2026-12-01 (S-4): جدول عدّادات حدّ المعدل خلف دوال definer
**أمان**
- جدول `rate_limit_events` صار خلف أمن الصفوف وبلا أي حق لدور التطبيق: الـ API يصل إليه فقط عبر خمس دوال SECURITY DEFINER ‏(rl_hit وrl_fail_wait وrl_fail وrl_sweep وrl_reset)‏، فلا يمكن قراءة العدّادات أو تعديلها إلا عبر هذه الأبواب.
- لا تغيير في السلوك ولا في قيم الحدود وتبقى في الإعدادات > الأمان > الحدود.
- ترحيل جديد 1460، وأُضيف الجدول إلى خطة إعادة تعيين البيانات كعنصر يُحفظ (KEEP).

- EN: recut 2026-12-09 - migration 1460 is tighten only on the 1380 signatures: the door rule on rl_reset and rl_sweep (signed job context) and grant-gate reasons on rl_hit and rl_fail_add; no redefined functions.
