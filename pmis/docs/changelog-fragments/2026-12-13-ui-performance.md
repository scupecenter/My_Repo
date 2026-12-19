## Faster screens, fewer duplicate requests

### تعديل
- الطلبات المتطابقة المتزامنة للقراءة تشترك في طلب شبكة واحد، والبحث أو الفلتر القديم يُلغى عند كتابة جديد فتصل نتيجة الأخير فقط، دون أي تخزين عام للردود.
- الشاشات الرئيسية تظهر بهيكل ثابت الأبعاد أثناء التحميل بدلاً من صفحة فارغة، والصور غير الحرجة تُحمّل عند الحاجة بينما الحرجة تبقى فورية، مع صيغ حديثة أصغر عند توفرها ورجوع تلقائي للأصل.

Safe fallback completed: a failed lazy route chunk shows the fixed-size error state with a reload retry instead of a blank page; critical images are high priority, and a failed image variant drops its picture sources so the fallback image actually shows.
