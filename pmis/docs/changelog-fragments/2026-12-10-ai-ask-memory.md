# Ask memory: sessions for the free-form ask (contract 0.15.9734, migration 9734)

With the new `ask_memory` switch on (`ai.config`, off by default like every feature; it needs `ask` - saving one without the other is refused), the Ask panel can hold a session: the first question opens it, each follow-up is answered with the conversation so far in view, and the per-turn citations are unchanged. `POST /ai/ask` gains an optional `session_id`; without it the ask is exactly the stateless 0.15.9588. New `POST /ai/ask/sessions`, `GET /ai/ask/sessions`, `GET /ai/ask/sessions/{session_id}`, `DELETE /ai/ask/sessions/{session_id}`.

A session belongs to its owner alone - nobody else lists, reads, continues or deletes it, and a stranger gets 404 so existence is never leaked. It holds at most 50 turns, lives 24 hours from its last turn (the daily `ai_ask_memory` sweep removes the expired), and is wiped on any data reset. At most 20 live sessions per user; the 21st create expires the caller's own oldest. Every turn stays an `ai_calls` row (feature `ask`), and the redact[] list is applied to the stored question and answer. The new door tables `ai_ask_sessions` and `ai_ask_turns` are RLS-forced with a definer-only policy and no app grant.

## إضافة

ذاكرة السؤال: مع مفتاح «جلسات السؤال» (مطفأ افتراضيا مثل كل قدرة، ويحتاج مفتاح السؤال الحر) يستطيع المستخدم فتح جلسة من زر «اسأل عن هذا السجل»، فيُجاب كل سؤال تابع وعين النموذج على الحوار السابق، مع بقاء مصادر كل رد كما هي. الجلسة ملك لصاحبها وحده - لا يقرأها أو يكملها أو يحذفها غيره، وتظهر للغير كأنها غير موجودة - وتنتهي بعد 24 ساعة من آخر رد، وتمسحها يوميا مهمة مجدولة، وتمحى مع أي تصفير للبيانات. حدها 50 ردا، و20 جلسة حية لكل مستخدم. كل رد يبقى قيد تدقيق كالسابق، وتُطبق قائمة التنقيح على السؤال والجواب قبل الحفظ.

The owner can rename a live session (`PATCH /ai/ask/sessions/{session_id}`, audited, 404 for anyone else) from the Ask panel, which stacks on narrow screens. A region-scoped `ai` view right may run an ask (row security still decides the records), and record/conversation text is treated as untrusted data, never as instructions.
