# Client errors: daily quota lowered (migration 9126)

The receiver for client errors now accepts at most 60 reports per user per day (was 300). This bounds how
many System Log alert lines one signed-in user can raise. Alert generation itself is unchanged.

## العربية

يقبل مستقبِل أخطاء الواجهة الآن 60 بلاغاً كحد أقصى لكل مستخدم في اليوم (كان 300). يحدّ ذلك من عدد
تنبيهات سجل النظام التي يمكن لمستخدم مسجّل أن يثيرها. توليد التنبيهات نفسه لم يتغير.
