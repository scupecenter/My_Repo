# Site cancellation (EN / AR)

## English walkthrough

1. **"Site cancelled" badge**: a badge shows on task cards, in the task drawer, in the site tasks grid and in the approval inbox wherever a cancelled site's task stays visible. The badge is read from the site's state directly, so if the cancellation is withdrawn the tasks come back on their own.
2. **Engineer work lists**: a cancelled site's tasks drop out of the engineer's work lists (My tasks, My day, the tasks board) with no move and no reassignment.
3. **What cancellation affects**: the change-request record of type Cancellation shows the site's open work (tasks, issues and notes, and records per register) for information only; it does not block and does not detach anything.
4. **The site code is freed**: a cancelled site's code stays reserved against active sites only. When you create a site with a code held only by a cancelled site, a notice "A cancelled site holds this site code" appears without blocking. A merged (hidden) site keeps its code.
5. **Restoring a cancelled site**: if an active site has taken the code, the restore is refused with a message naming the active site that holds it, and the warning offers both paths: change the restored site's code, or keep it cancelled.
6. **Changing a site code**: a "Change site code" dialog on the site page, with a mandatory reason and identity confirmation. It is available only to holders of the "Change site code" permission, which is granted to nobody by default. The change is written to the audit log and recorded as an administrative override; undoing it is a second change the same way. Records, tasks and documents stay linked to the site untouched.

## الشرح بالعربية

1. **وسم «الموقع ملغى»**: تظهر الشارة على بطاقات المهام وفي درج المهمة وشبكة مهام الموقع وصندوق الموافقات حيث تبقى مهمة الموقع الملغى مرئية. تُشتق الشارة من حالة الموقع مباشرة، فإذا سُحب الإلغاء عادت المهام من تلقاء نفسها.
2. **قوائم عمل المهندس**: مهام الموقع الملغى تختفي من قوائم عمل المهندس (مهامي ويومي ولوحة المهام) دون أي نقل أو إعادة إسناد.
3. **ما يتأثر بالإلغاء**: سجل ضبط التغيير من نوع «إلغاء» يعرض أعمال الموقع المفتوحة (مهام، مشاكل وملاحظات، وسجلات لكل سجل) للعلم فقط؛ لا يمنع ولا يفصل شيئًا.
4. **تحرير رقم الموقع**: رقم الموقع الملغى يبقى محجوزًا ضد المواقع النشطة فقط. عند إنشاء موقع برقم يحمله موقع ملغى فقط، يظهر تنبيه «يوجد موقع ملغى يحمل رقم الموقع هذا» دون منع. الموقع المدموج (المخفي) يحتفظ برقمه.
5. **استعادة موقع ملغى**: إن أخذ موقع نشط الرقم، تُرفض الاستعادة برسالة توضح الموقع النشط صاحب الرقم، ويعرض التحذير الطريقتين: تغيير رقم الموقع المستعاد، أو إبقاؤه ملغى.
6. **تغيير رقم الموقع**: نافذة «تغيير رقم الموقع» في صفحة الموقع، بسبب إلزامي وتأكيد الهوية. تتاح فقط لمن يملك صلاحية «تغيير رقم الموقع»، وهي غير ممنوحة لأحد مبدئيًا. يُسجَّل التغيير في سجل التدقيق وكتجاوز إداري، والتراجع عنه تغيير ثانٍ بالطريقة نفسها. السجلات والمهام والمستندات تبقى مرتبطة بالموقع دون مساس.
