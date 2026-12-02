U-16 One unread answer over conversations, and reactions on messages (migration 3995): new read `GET /me/conversations/unread` ({messages, announcements, mentions, total}), each number from its own store's rule. A message can be acknowledged with a thumbs-up (table `message_reactions`, routes `PUT`/`DELETE /messages/{message_id}/reactions`), like a comment. The Inbox and Messages show one "Unread conversations" line. Messages, announcements and comments stay separate; announcements keep agree/disagree instead of reactions. No permission key.

## 2026-12-03 (إضافة): عدّاد واحد للمحادثات غير المقروءة وتفاعلات على الرسائل
**إضافة**
- سطر «محادثات غير مقروءة» في صندوق الوارد وصفحة الرسائل يجمع الرسائل والإشارات والإعلانات بانتظار الرد، ولكل رقم قاعدة قائمته نفسها.
- بوابة قراءة جديدة: GET /me/conversations/unread.
- إبهام «استلمت» على كل رسالة (جدول message_reactions)، مثل تفاعلات التعليقات.
**قرارات**
- الرسائل والإعلانات والتعليقات تبقى منفصلة. الإعلانات تبقى بموافقة/عدم موافقة بدل التفاعلات. لا مفتاح صلاحية جديد.
