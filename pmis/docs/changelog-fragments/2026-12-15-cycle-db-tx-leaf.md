EN: Break the db.service -> config -> session-context and db.service -> logs/context dependency cycles by moving the Tx type into a leaf module (db/tx.ts); DbService re-exports it unchanged and session-context/logs import the leaf directly. No behaviour change.

AR:
كسر دورتي الاعتماد بين خدمة قاعدة البيانات والإعدادات وسياق الجلسة والسجلات بنقل نوع المعاملة إلى وحدة مستقلة، مع بقاء إعادة تصديره من خدمة قاعدة البيانات كما هو. لا تغيير في السلوك.
