## 2026-11-29: warning for linked task sources (LH-11 follow-up, migration 1197, contract 0.15.1197)
### إضافة
- تحذير (دون منع) في نافذة السجل عندما يرتبط سجل بسجل آخر في نفس الموقع وكلاهما مصدر لنفس المهمة المفتوحة. يُضبط من الإعدادات > السجلات > أنواع الروابط (يعمل افتراضيا). تفسير مقترح للقاعدة، يرجى التصحيح.
- Warning (never a block) in the record drawer when linked records of one site are all a source (task_source_rules) of the same open task. Switch per link type in Settings. Interpretation, please correct.
### إصلاح
- Fix: the web hook for `GET /record-links` put the query in the path and the client refused it; it now sends `kind` and `id` as query.
