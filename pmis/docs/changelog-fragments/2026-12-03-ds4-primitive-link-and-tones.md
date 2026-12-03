## DS-4: the Button renders links and the StatusChip covers every palette (no migration)

The DS-4 `Button` now renders a router link (`to`) or a plain anchor (`href`) with the same classes, so a link styled as a button can convert without changing where it goes. The `StatusChip` gains five tones for the palettes screens already use: `accent` (accentSoft), `mute` (card2), `ok` (okSoft), `warn` (warnSoft) and `danger` (dangerSoft). No screen changes in this step; the follow-up batches convert the items that waited for these.

### قرارات
- مكوّن Button يمكنه الآن عرض رابط (داخلي أو خارجي) بنفس شكل الزر، ومكوّن StatusChip يغطي خمس درجات لونية إضافية مستخدمة فعلاً في الشاشات.

### تعديل
- لا تغيير في أي شاشة في هذه الخطوة؛ الدفعات التالية تحوّل العناصر التي كانت تنتظر هاتين الإضافتين.
