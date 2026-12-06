# Field mode offline queue (EN / AR)

## English walkthrough

Field mode can keep working without a connection. Each part is a switch in Settings > Screens > Field mode, and every switch is off by default, so nothing changes until you turn one on. Anything you do offline is saved in the device queue (the same queue as snag photos) and sent when the connection returns, through the same routes and permissions as online work. Each action carries an Idempotency-Key, so a retry never writes a second copy.

1. **Warehouse notices**: turn on "Warehouse notices" to get a Warehouse tab in field mode. Pick the notice type (delivery, or TE or CW return), the site, and items you type or scan, with quantities. The notice is queued and sent when you are back online, then waits for the usual document approval.
2. **Task comments**: turn on "Comments via offline work queue" to get a Comment button beside each task. The comment is queued and posted when you are back online, in the order you wrote them, once only.
3. **Receiving against a purchase order**: turn on "Receiving via offline work queue" to get a Receiving tab. Pick an approved purchase order, then type or scan items and their received quantities. The receipt is queued and sent once, then waits for the usual approval; stock does not change before it.
4. **Equipment hand-out and return**: turn on "Equipment hand-out and return via offline work queue" to get an Equipment tab. Find a tool by scanning its code or typing the asset or serial number, then "Hand to me" or "Return to warehouse". The action is queued and sent once through the equipment register's own routes, so it passes the same approval levels as online work.
5. **Checklist ticking**: turn on "Checklist ticking via offline work queue" to get a Checklist button beside each task. Ticks and unticks are queued and sent in the order you made them.

No new tables, roles or permissions in this family.

## الشرح بالعربية

يستطيع وضع الميدان متابعة العمل دون اتصال. كل جزء له مفتاح في الإعدادات > الشاشات > وضع الميدان، وكل مفتاح متوقف افتراضيًا فلا يتغير شيء حتى تفعله. يُحفظ ما تفعله دون اتصال في طابور الجهاز (الطابور نفسه الخاص بصور الملاحظات) ويُرسل عند عودة الاتصال، بالمسارات والصلاحيات نفسها كما في العمل بالاتصال. كل إجراء يحمل مفتاح Idempotency-Key فلا تكتب إعادة الإرسال نسخة ثانية أبدًا.

1. **إشعارات المخزن**: فعّل «إشعارات المخزن» لتظهر لسانة «المخزن» في وضع الميدان. اختر نوع الإشعار (تسليم أو إرجاع TE أو CW) والموقع، وأصنافًا تكتبها أو تمسحها مع كمياتها. يُحفظ الإشعار في الطابور ويُرسل عند عودة الاتصال، ثم ينتظر اعتماد المستند المعتاد.
2. **تعليقات المهام**: فعّل «تعليقات عبر طابور العمل دون اتصال» ليظهر زر «تعليق» بجانب كل مهمة. يُحفظ التعليق في الطابور ويُنشر عند عودة الاتصال بترتيب الكتابة، مرة واحدة فقط.
3. **الاستلام مقابل أمر شراء**: فعّل «الاستلام عبر طابور العمل دون اتصال» لتظهر لسانة «الاستلام». اختر أمر شراء معتمدًا، ثم أصنافًا تكتبها أو تمسحها وكمياتها المستلمة. يُحفظ الاستلام في الطابور ويُرسل مرة واحدة، ثم ينتظر الاعتماد المعتاد ولا يتغير المخزون قبله.
4. **تسليم المعدات وإعادتها**: فعّل «تسليم واستلام المعدات عبر طابور العمل دون اتصال» لتظهر لسانة «المعدات». ابحث عن أداة بمسح رمزها أو كتابة رقم المعدة أو الرقم التسلسلي، ثم «تسليمها لي» أو «إعادتها إلى المخزن». يُحفظ الإجراء في الطابور ويُرسل مرة واحدة عبر مسارات سجل الأدوات والمعدات نفسها، فيمر بمستويي الاعتماد كما لو أُجري بالاتصال.
5. **تأشير قوائم التحقق**: فعّل «تأشير قوائم التحقق عبر طابور العمل دون اتصال» ليظهر زر «قائمة التحقق» بجانب كل مهمة. تُحفظ التأشيرات وإلغاؤها في الطابور وتُرسل بترتيب كتابتها.

لا جداول ولا أدوار ولا صلاحيات جديدة في هذه العائلة.
