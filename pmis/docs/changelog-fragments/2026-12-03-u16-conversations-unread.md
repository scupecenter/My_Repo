U-16 One unread answer over conversations (no migration): new read `GET /me/conversations/unread` ({messages, announcements, mentions, total}), each number from its own store's rule. The Inbox and Messages show one "Unread conversations" line. Messages, announcements and comments stay separate. No table or key.

## 2026-12-03 (إضافة): عدّاد واحد للمحادثات غير المقروءة
**إضافة**
- سطر «محادثات غير مقروءة» في صندوق الوارد وصفحة الرسائل يجمع الرسائل والإشارات والإعلانات بانتظار الرد، ولكل رقم قاعدة قائمته نفسها.
- بوابة قراءة جديدة: GET /me/conversations/unread.
**قرارات**
- الرسائل والإعلانات والتعليقات تبقى منفصلة. لا جدول جديد ولا مفتاح صلاحية جديد. التفاعلات على الرسائل تحتاج جدولًا جديدًا، وهي معلّقة بانتظار قرار.
