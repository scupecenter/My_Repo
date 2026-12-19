## Ask semantic index (ITEM-ASK-SEMANTIC-INDEX, migration 9735, contract 0.15.9735)

An embeddings index over documents, with the doors ready for Connect messages, Mail, Calendar and dashboards as their modules land. The one rule: **the index never answers, it only ranks** - every hit is re-read through the AI record reader as the calling user (row security, masked fields omitted, hidden records dropped without a trace) before anything reaches a prompt, so a permission change or a new mask is effective immediately with no re-index.

- Settings > AI: the `semantic_index` feature switch (off by default; needs ask or semantic search), an embeddings model per provider, and the new Semantic index block: five per-source doors (each off on its own), vector size, chunk size and overlap, and the most candidates one ask may re-read, with the per-source ingestion state. Saved with a reason and step-up, audited.
- The ask gains an optional "search semantically" pass: the question is embedded (one audited call), the index ranks candidates, and the survivors join the prompt and the citations exactly like reader records.
- Ingestion runs hourly per source (documents live now; the other kinds are inert until their modules land); a daily tombstone sweep forgets sources that vanished. Masked fields are omitted and the redact list is applied before anything is embedded. Every embedding call is an ai_calls row of feature semantic_index.
- The index is derived data: door tables with forced row security, no app grant, wiped on any data reset and rebuilt by the ticks.
- Deploy prerequisite: the pgvector extension on the database (PostgreSQL 16).

## الفهرس الدلالي للسؤال (البند ITEM-ASK-SEMANTIC-INDEX، الترحيل 9735، العقد 0.15.9735)

فهرس تضمين دلالي للمستندات، مع أبواب جاهزة لرسائل المحادثة والبريد والتقويم ولوحات المعلومات عند وصول وحداتها. القاعدة الواحدة: **الفهرس لا يجيب، بل يرتّب فقط** - كل نتيجة تُعاد قراءتها عبر قارئ السجلات بصلاحيات المستخدم نفسه (أمان الصفوف، حذف الحقول المقنّعة، والسجلات المخفية تُسقط بلا أثر) قبل أن تصل إلى أي موجه، فأي تغيير في الصلاحيات أو قناع جديد يسري فورًا دون إعادة فهرسة.

- في الإعدادات > الذكاء الاصطناعي: مفتاح قدرة `semantic_index` (مغلق افتراضيًا؛ يتطلب السؤال الحر أو البحث الدلالي)، ونموذج تضمين لكل مزود، وكتلة الفهرس الدلالي الجديدة: خمسة أبواب مصادر (كل باب مغلق وحده)، وحجم المتجه وحجم المقطع والتداخل وأقصى عدد مرشحين، مع حالة الفهرسة لكل مصدر. تُحفظ بسبب وتحقق مُصعّد، ومُدقَّقة.
- السؤال الحر يكسب تمرير «بحث دلالي» اختياريًا: يُضمَّن السؤال (نداء مُدقَّق واحد)، يرتّب الفهرس المرشحين، وتنضم النتائج الباقية إلى الموجه والاستشهادات تمامًا كسجلات القارئ.
- الفهرسة تعمل كل ساعة لكل مصدر (المستندات فعّالة الآن؛ والأنواع الأخرى خاملة حتى وصول وحداتها)؛ وكنس يومي ينسى المصادر المحذوفة. تُحذف الحقول المقنّعة وتُطبَّق قائمة التنقيح قبل أي تضمين. كل نداء تضمين سجل في ai_calls بقدرة semantic_index.
- الفهرس بيانات مشتقة: جداول أبواب بأمان صفوف قسري، بلا منح لدور التطبيق، تُمسح عند أي إعادة ضبط ويُعاد بناؤها بالمهام.
- شرط النشر: امتداد pgvector على قاعدة البيانات (PostgreSQL 16).

Semantic settings gain `min_score` (0..1, hits below it never join an ask) and an `emergency_stop` that refuses search and ingestion at once; chunk text is redact[]-cleaned before embedding and storage, a hit the caller may not read is skipped silently, and the embeddings call door accepts the `semantic_index` feature for a region-scoped `ai` view right. The memory settings block survives the semantic config rebuild.
