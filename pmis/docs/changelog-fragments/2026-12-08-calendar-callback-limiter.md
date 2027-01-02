## Calendar sync: limiter on the public callback, provider links checked (P-L4)

## العربية

### أمان
- نداء OAuth العام لمزامنة التقويم محدود الآن بعشرين طلباً في الدقيقة لكل عنوان.
- روابط الصفحات التالية ورابط delta التي يعيدها Microsoft Graph لا تُتبع مع رمز Bearer إلا إذا كانت https على المضيف graph.microsoft.com نفسه؛ وإلا يبدأ قراءة كاملة من جديد أو يفشل الطلب.
